// Game rules. No networking here: the server calls these and broadcasts views.
// Functions mutate the state they're given. Randomness and time are passed in
// so tests can run whole games deterministically.

import type {
  FinalChoice,
  GameState,
  Input,
  Phase,
  Player,
  Rng,
  Role,
  Settings,
  View,
  Vote,
} from './types.ts';

export const MAX_PLAYERS = 16;

const SECONDS = {
  normal: { roleReveal: 60, mission: 300, discussion: 240, vote: 60, banishReveal: 10, night: 90, finalVote: 60, finalVoteResult: 8 },
  quick: { roleReveal: 20, mission: 15, discussion: 30, vote: 20, banishReveal: 5, night: 25, finalVote: 20, finalVoteResult: 4 },
};
const STEP_MS = {
  normal: { voteReveal: 2500, breakfast: 1500, finalReveal: 3000, tail: 5000 },
  quick: { voteReveal: 800, breakfast: 400, finalReveal: 1000, tail: 2500 },
};

// ---------- helpers ----------

export function defaultTraitors(n: number): number {
  return n <= 8 ? 2 : 3;
}
export function defaultEndgameAt(n: number): number {
  return n <= 8 ? 3 : 4;
}

export function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pick<T>(arr: T[], rng: Rng): T {
  return arr[Math.floor(rng() * arr.length)];
}

function secs(s: GameState, key: keyof (typeof SECONDS)['normal']): number {
  return SECONDS[s.settings.quick ? 'quick' : 'normal'][key] * 1000;
}
function steps(s: GameState) {
  return STEP_MS[s.settings.quick ? 'quick' : 'normal'];
}

const alive = (s: GameState): Player[] => s.order.map((id) => s.players[id]).filter((p) => p.alive);
const aliveWithRole = (s: GameState, role: Role) => alive(s).filter((p) => p.role === role);
/** players we wait for before moving on early: alive and present */
const active = (s: GameState) => alive(s).filter((p) => p.connected || p.bot);

function allActiveSubmitted(s: GameState): boolean {
  const a = active(s);
  return a.length > 0 && a.every((p) => s.inputs[p.id]);
}

type PhaseInit = Phase extends infer P
  ? P extends Phase
    ? Omit<P, 'id' | 'startedAt' | 'deadline'> & { duration: number | null }
    : never
  : never;

function setPhase(s: GameState, now: number, init: PhaseInit) {
  const { duration, ...rest } = init;
  s.phase = { ...rest, id: s.nextPhaseId++, startedAt: now, deadline: duration == null ? null : now + duration } as Phase;
  s.inputs = {};
}

// ---------- setup ----------

export function createGame(code: string, now: number, settings?: Partial<Settings>): GameState {
  return {
    code,
    settings: { traitors: null, endgameAt: null, quick: false, hideEndgameRoles: true, minPlayers: 6, ...settings },
    players: {},
    order: [],
    phase: { type: 'lobby', id: 0, day: 0, startedAt: now, deadline: null },
    inputs: {},
    endgame: false,
    traitorChat: [],
    log: [],
    suspicions: [],
    nextPhaseId: 1,
  };
}

export function addPlayer(
  s: GameState,
  p: { id: string; name: string; token: string; bot?: boolean },
  now: number,
): string | null {
  if (s.phase.type !== 'lobby') return 'The game has already started.';
  const name = p.name.trim().slice(0, 20);
  if (!name) return 'Enter a name.';
  if (s.order.length >= MAX_PLAYERS) return 'The game is full.';
  if (s.order.some((id) => s.players[id].name.toLowerCase() === name.toLowerCase())) return 'That name is taken.';
  s.players[p.id] = {
    id: p.id,
    name,
    token: p.token,
    bot: !!p.bot,
    joinedAt: now,
    connected: !p.bot,
    alive: true,
    role: null,
    shield: false,
    out: null,
    revealedRole: null,
  };
  s.order.push(p.id);
  return null;
}

export function removePlayer(s: GameState, id: string): string | null {
  if (s.phase.type !== 'lobby') return 'Players can only be removed in the lobby.';
  if (!s.players[id]) return 'No such player.';
  delete s.players[id];
  s.order = s.order.filter((x) => x !== id);
  return null;
}

export function updateSettings(s: GameState, patch: Partial<Settings>): string | null {
  if (s.phase.type !== 'lobby') return 'Settings can only be changed in the lobby.';
  s.settings = { ...s.settings, ...patch };
  return null;
}

export function startGame(s: GameState, rng: Rng, now: number): string | null {
  if (s.phase.type !== 'lobby') return 'The game has already started.';
  const n = s.order.length;
  if (n < s.settings.minPlayers) return `Need at least ${s.settings.minPlayers} players.`;
  const traitors = Math.min(s.settings.traitors ?? defaultTraitors(n), Math.floor((n - 1) / 2));
  const shuffled = shuffle(s.order, rng);
  for (const id of s.order) {
    Object.assign(s.players[id], { alive: true, role: 'faithful', shield: false, out: null, revealedRole: null });
  }
  for (const id of shuffled.slice(0, traitors)) s.players[id].role = 'traitor';
  s.endgame = false;
  s.traitorChat = [];
  s.log = [];
  s.suspicions = [];
  setPhase(s, now, { type: 'roleReveal', day: 1, duration: secs(s, 'roleReveal') });
  return null;
}

/** Back to the lobby with the same players. */
export function resetToLobby(s: GameState, now: number) {
  for (const id of s.order) {
    Object.assign(s.players[id], { alive: true, role: null, shield: false, out: null, revealedRole: null });
  }
  s.endgame = false;
  s.traitorChat = [];
  s.log = [];
  s.suspicions = [];
  setPhase(s, now, { type: 'lobby', day: 0, duration: null });
}

// ---------- player actions ----------

export function act(s: GameState, playerId: string, input: Input, rng: Rng, now: number): string | null {
  const p = s.players[playerId];
  if (!p) return 'You are not in this game.';
  if (!p.alive) return 'You are out of the game.';
  const ph = s.phase;

  switch (input.kind) {
    case 'ready':
      if (ph.type !== 'roleReveal' && ph.type !== 'mission' && ph.type !== 'discussion') return 'Nothing to be ready for.';
      break;
    case 'vote': {
      if (ph.type !== 'vote') return 'Voting is not open.';
      if (input.target === playerId) return "You can't vote for yourself.";
      if (!ph.candidates.includes(input.target)) return 'Not a valid choice.';
      break;
    }
    case 'night': {
      if (ph.type !== 'night') return 'It is not night.';
      const t = s.players[input.target];
      if (!t || !t.alive || t.id === playerId) return 'Not a valid choice.';
      if (p.role === 'traitor' && t.role === 'traitor') return "You can't murder a fellow Traitor.";
      break;
    }
    case 'final':
      if (ph.type !== 'finalVote') return 'There is no final vote right now.';
      break;
  }
  s.inputs[playerId] = input;
  tick(s, rng, now);
  return null;
}

export function traitorChat(s: GameState, playerId: string, text: string, now: number): string | null {
  const p = s.players[playerId];
  if (!p || p.role !== 'traitor' || !p.alive) return 'Not allowed.';
  if (s.phase.type !== 'night') return 'Traitors can only talk at night.';
  const t = text.trim().slice(0, 200);
  if (!t) return null;
  s.traitorChat.push({ from: playerId, text: t, at: now });
  return null;
}

// ---------- phase progression ----------

/** Advance the game if the current phase is complete. Returns true if anything changed. */
export function tick(s: GameState, rng: Rng, now: number): boolean {
  let changed = false;
  // A transition can complete the next phase immediately (e.g. nobody active), so loop a little.
  for (let i = 0; i < 10 && isComplete(s, now); i++) {
    advance(s, rng, now);
    changed = true;
  }
  return changed;
}

function isComplete(s: GameState, now: number): boolean {
  const ph = s.phase;
  if (ph.type === 'lobby' || ph.type === 'over') return false;
  if (ph.deadline != null && now >= ph.deadline) return true;
  switch (ph.type) {
    case 'roleReveal':
    case 'mission':
    case 'discussion':
    case 'vote':
    case 'finalVote':
      return allActiveSubmitted(s);
    case 'night':
      return allActiveSubmitted(s) && traitorsAgree(s);
    default:
      return false; // reveals only end on their timer
  }
}

function traitorsAgree(s: GameState): boolean {
  const picks = aliveWithRole(s, 'traitor').map((t) => (s.inputs[t.id] as { target?: string } | undefined)?.target);
  return picks.every((x) => x && x === picks[0]);
}

function advance(s: GameState, rng: Rng, now: number) {
  const ph = s.phase;
  const day = ph.day;
  switch (ph.type) {
    case 'roleReveal':
      return setPhase(s, now, { type: 'mission', day, duration: secs(s, 'mission') });
    case 'mission':
      return setPhase(s, now, { type: 'discussion', day, duration: secs(s, 'discussion') });
    case 'discussion':
      return openVote(s, now, alive(s).map((p) => p.id), false);
    case 'vote':
      return resolveVote(s, rng, now, ph.candidates, ph.runoff);
    case 'voteReveal':
      if (ph.banished == null) return openVote(s, now, ph.tied, true);
      return banish(s, now, ph.banished);
    case 'banishReveal':
      return afterBanishment(s, now, rng);
    case 'night':
      return resolveNight(s, rng, now);
    case 'breakfast':
      return setPhase(s, now, { type: 'mission', day: day + 1, duration: secs(s, 'mission') });
    case 'finalVote':
      return resolveFinalVote(s, now);
    case 'finalVoteResult':
      if (ph.unanimous) return finalReveal(s, rng, now);
      return setPhase(s, now, { type: 'discussion', day, duration: secs(s, 'discussion') });
    case 'finalReveal':
      return finish(s, now);
  }
}

function openVote(s: GameState, now: number, candidates: string[], runoff: boolean) {
  setPhase(s, now, { type: 'vote', day: s.phase.day, candidates, runoff, duration: secs(s, 'vote') });
}

function resolveVote(s: GameState, rng: Rng, now: number, candidates: string[], runoff: boolean) {
  const votes: Vote[] = alive(s).map((p) => ({
    voter: p.id,
    target: (s.inputs[p.id] as { target?: string } | undefined)?.target ?? null,
  }));
  const tally: Record<string, number> = {};
  for (const v of votes) if (v.target) tally[v.target] = (tally[v.target] ?? 0) + 1;
  const max = Math.max(0, ...Object.values(tally));
  let tied = max === 0 ? [...candidates] : Object.keys(tally).filter((id) => tally[id] === max);
  let banished: string | null = null;
  let randomPick = false;
  if (tied.length === 1) banished = tied[0];
  else if (runoff) {
    banished = pick(tied, rng);
    randomPick = true;
  }
  tied = s.order.filter((id) => tied.includes(id));
  const stepMs = steps(s).voteReveal;
  // Show the votes that were cast; non-voters at the end.
  const ordered = [...shuffle(votes.filter((v) => v.target), rng), ...votes.filter((v) => !v.target)];
  setPhase(s, now, {
    type: 'voteReveal',
    day: s.phase.day,
    votes: ordered,
    tally,
    tied,
    banished,
    runoff,
    randomPick,
    stepMs,
    duration: ordered.length * stepMs + steps(s).tail,
  });
}

function banish(s: GameState, now: number, id: string) {
  const p = s.players[id];
  p.alive = false;
  p.out = { how: 'banished', day: s.phase.day };
  const hidden = s.endgame && s.settings.hideEndgameRoles;
  p.revealedRole = hidden ? null : p.role;
  s.log.push({ day: s.phase.day, kind: 'banished', player: id });
  setPhase(s, now, { type: 'banishReveal', day: s.phase.day, playerId: id, role: p.revealedRole, duration: secs(s, 'banishReveal') });
}

function afterBanishment(s: GameState, now: number, rng: Rng) {
  const n = alive(s).length;
  const traitors = aliveWithRole(s, 'traitor').length;
  const faithful = n - traitors;
  if (faithful === 0) return finalReveal(s, rng, now);
  if (s.endgame) {
    if (n <= 2) return finalReveal(s, rng, now);
    return setPhase(s, now, { type: 'finalVote', day: s.phase.day, duration: secs(s, 'finalVote') });
  }
  // TODO (milestone 5): secretly recruit a replacement Traitor instead of ending.
  if (traitors === 0) return finalReveal(s, rng, now);
  if (n <= endgameAt(s)) {
    s.endgame = true;
    return setPhase(s, now, { type: 'finalVote', day: s.phase.day, duration: secs(s, 'finalVote') });
  }
  setPhase(s, now, { type: 'night', day: s.phase.day, duration: secs(s, 'night') });
}

function endgameAt(s: GameState): number {
  return s.settings.endgameAt ?? defaultEndgameAt(s.order.length);
}

function resolveNight(s: GameState, rng: Rng, now: number) {
  const traitors = aliveWithRole(s, 'traitor');
  const faithful = aliveWithRole(s, 'faithful');
  const picks = traitors
    .map((t) => (s.inputs[t.id] as { target?: string } | undefined)?.target)
    .filter((x): x is string => !!x && s.players[x]?.alive && s.players[x].role === 'faithful');

  let target: string | null = null;
  if (picks.length) target = pick(picks, rng); // agreed picks are all identical anyway
  else if (faithful.length) target = pick(faithful, rng).id;

  for (const f of faithful) {
    const t = (s.inputs[f.id] as { target?: string } | undefined)?.target;
    if (t) s.suspicions.push({ day: s.phase.day, voter: f.id, target: t });
  }

  let murdered: string | null = null;
  if (target && !s.players[target].shield) {
    murdered = target;
    const p = s.players[target];
    p.alive = false;
    p.out = { how: 'murdered', day: s.phase.day };
    s.log.push({ day: s.phase.day + 1, kind: 'murdered', player: target });
  } else {
    s.log.push({ day: s.phase.day + 1, kind: 'noMurder' });
  }
  for (const p of Object.values(s.players)) p.shield = false; // shields last one night

  const arrivals = shuffle(alive(s).map((p) => p.id), rng);
  const stepMs = steps(s).breakfast;
  setPhase(s, now, {
    type: 'breakfast',
    day: s.phase.day + 1,
    arrivals,
    murdered,
    stepMs,
    duration: (arrivals.length + 2) * stepMs + steps(s).tail,
  });
}

function resolveFinalVote(s: GameState, now: number) {
  const choices = alive(s).map((p) => ({
    player: p.id,
    // Anyone who doesn't choose in time counts as wanting to end.
    choice: ((s.inputs[p.id] as { choice?: FinalChoice } | undefined)?.choice ?? 'end') as FinalChoice,
  }));
  const unanimous = choices.every((c) => c.choice === 'end');
  setPhase(s, now, { type: 'finalVoteResult', day: s.phase.day, choices, unanimous, duration: secs(s, 'finalVoteResult') });
}

function finalReveal(s: GameState, rng: Rng, now: number) {
  const order = shuffle(alive(s), rng).map((p) => ({ player: p.id, role: p.role as Role }));
  const stepMs = steps(s).finalReveal;
  setPhase(s, now, { type: 'finalReveal', day: s.phase.day, order, stepMs, duration: order.length * stepMs + steps(s).tail });
}

function finish(s: GameState, now: number) {
  const traitors = aliveWithRole(s, 'traitor');
  const winner = traitors.length ? 'traitors' : 'faithful';
  const winners = (traitors.length ? traitors : aliveWithRole(s, 'faithful')).map((p) => p.id);
  setPhase(s, now, { type: 'over', day: s.phase.day, winner, winners, duration: null });
}

// ---------- per-player view ----------

export function viewFor(s: GameState, playerId: string | null): View {
  const over = s.phase.type === 'over';
  const me = playerId ? s.players[playerId] : undefined;
  const isTraitor = !!me && me.role === 'traitor';

  const view: View = {
    code: s.code,
    settings: s.settings,
    phase: s.phase,
    endgame: s.endgame,
    players: s.order.map((id) => {
      const p = s.players[id];
      return {
        id,
        name: p.name,
        alive: p.alive,
        connected: p.connected,
        bot: p.bot,
        out: p.out,
        revealedRole: over ? p.role : p.revealedRole,
      };
    }),
    submitted: Object.keys(s.inputs),
    log: s.log,
    me: me
      ? { id: me.id, name: me.name, role: me.role, alive: me.alive, shield: me.shield, input: s.inputs[me.id] ?? null }
      : null,
  };

  if (isTraitor) {
    const team = s.order.filter((id) => s.players[id].role === 'traitor');
    const picks: Record<string, string> = {};
    if (s.phase.type === 'night') {
      for (const id of team) {
        const inp = s.inputs[id];
        if (inp?.kind === 'night') picks[id] = inp.target;
      }
    }
    view.traitor = { team, picks, chat: s.traitorChat };
  }
  if (over) view.suspicions = s.suspicions;
  return view;
}

/** When the server should next call tick() (null = no timer running). */
export function nextDeadline(s: GameState): number | null {
  return s.phase.deadline;
}

// ---------- presence ----------

/** Apply who is currently connected. Bots are always present. */
export function applyPresence(s: GameState, presence: Record<string, boolean>) {
  for (const id of s.order) {
    const p = s.players[id];
    if (!p.bot) p.connected = !!presence[id];
  }
}

// ---------- bots (for testing with fewer real people) ----------

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Let any bot whose "thinking time" has passed make its move. Returns true if anything changed. */
export function runBots(s: GameState, rng: Rng, now: number): boolean {
  let changed = false;
  for (let i = 0; i < 40; i++) {
    const phaseId = s.phase.id;
    const bot = alive(s).find((p) => {
      if (!p.bot || s.inputs[p.id]) return false;
      const delay = (s.settings.quick ? 500 : 1500) + (hash(p.id + phaseId) % (s.settings.quick ? 2500 : 6000));
      return now >= s.phase.startedAt + delay && botInput(s, p, rng) != null;
    });
    if (!bot) break;
    act(s, bot.id, botInput(s, bot, rng)!, rng, now);
    changed = true;
  }
  return changed;
}

function botInput(s: GameState, bot: Player, rng: Rng): Input | null {
  const ph = s.phase;
  const others = alive(s).filter((p) => p.id !== bot.id);
  switch (ph.type) {
    case 'roleReveal':
    case 'mission':
    case 'discussion':
      return { kind: 'ready' };
    case 'vote': {
      const c = ph.candidates.filter((id) => id !== bot.id);
      return c.length ? { kind: 'vote', target: pick(c, rng) } : null;
    }
    case 'night': {
      if (bot.role === 'traitor') {
        // Go along with a fellow Traitor's pick if there is one.
        const existing = aliveWithRole(s, 'traitor')
          .map((t) => s.inputs[t.id])
          .find((x): x is { kind: 'night'; target: string } => x?.kind === 'night');
        if (existing) return { kind: 'night', target: existing.target };
        const targets = others.filter((p) => p.role !== 'traitor');
        return targets.length ? { kind: 'night', target: pick(targets, rng).id } : null;
      }
      return others.length ? { kind: 'night', target: pick(others, rng).id } : null;
    }
    case 'finalVote':
      return { kind: 'final', choice: rng() < 0.7 ? 'end' : 'banish' };
    default:
      return null;
  }
}
