// Game rules. No networking here: the server calls these and stores the result.
// Functions mutate the state they're given. Randomness and time are passed in
// so tests can run whole games deterministically.
//
// Pacing: there are no countdowns pushing people along. Phases move on when
// everyone present is ready, or when the person whose turn it is presses a
// button (revealing their vote, their role, and so on).

import { QUESTIONS } from './questions.ts';
import { STALE_STEP, stepKey } from './names.ts';
import type {
  FinalChoice,
  GameState,
  Input,
  MissionPublic,
  MissionSecret,
  MissionType,
  Objective,
  Phase,
  Player,
  Rng,
  Role,
  Settings,
  View,
  Vote,
} from './types.ts';

export const MAX_PLAYERS = 16;
export const MISSION_TYPES: MissionType[] = ['envelopes', 'vault', 'balloon', 'quiz'];
const QUIZ_LENGTH = 5;
const QUIZ_PASS = 3;
const VAULT_ATTEMPTS = 3;

// Money each mission can add to the pot.
export const PRIZES = {
  envelopes: 1500,
  /** by attempt number: opened first time, second, third */
  vault: [2000, 1500, 1000],
  quizPerCorrect: 400,
  balloonPerPump: 100,
};
const BALLOON_TARGET = 10;
const BALLOON_MAX_PER_TURN = 3;

const PACE = {
  normal: { botMin: 1500, botSpread: 4000, breakfastStep: 1500 },
  quick: { botMin: 300, botSpread: 1200, breakfastStep: 400 },
};
const pace = (s: GameState) => PACE[s.settings.quick ? 'quick' : 'normal'];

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

const alive = (s: GameState): Player[] => s.order.map((id) => s.players[id]).filter((p) => p.alive);
const aliveWithRole = (s: GameState, role: Role) => alive(s).filter((p) => p.role === role);
/** players we wait for before moving on: alive and present */
const active = (s: GameState) => alive(s).filter((p) => p.connected || p.bot);
const present = (p: Player | undefined) => !!p && (p.bot || p.connected);

function allSubmitted(s: GameState, ids: string[]): boolean {
  const waitFor = ids.filter((id) => present(s.players[id]));
  return waitFor.length > 0 && waitFor.every((id) => s.inputs[id]);
}
const allActiveSubmitted = (s: GameState) => allSubmitted(s, alive(s).map((p) => p.id));

/** The person whose turn it is presses the button, unless they're a bot or away. */
function canControl(s: GameState, speaker: string, actor: string): boolean {
  const p = s.players[speaker];
  return actor === speaker || !p || !present(p) || p.bot;
}

type PhaseInit = Phase extends infer P
  ? P extends Phase
    ? Omit<P, 'id' | 'startedAt' | 'deadline'> & { deadline?: number | null }
    : never
  : never;

function setPhase(s: GameState, now: number, init: PhaseInit) {
  s.phase = { deadline: null, ...init, id: s.nextPhaseId++, startedAt: now } as Phase;
  s.inputs = {};
  s.lastChange = now;
}

/** Players in seating order, starting from a random seat. */
function aroundTheTable(s: GameState, ids: string[], rng: Rng): string[] {
  const seated = s.order.filter((id) => ids.includes(id));
  if (!seated.length) return seated;
  const start = Math.floor(rng() * seated.length);
  return [...seated.slice(start), ...seated.slice(0, start)];
}

// ---------- setup ----------

export function createGame(code: string, now: number, settings?: Partial<Settings>): GameState {
  return {
    code,
    settings: { traitors: null, endgameAt: null, quick: false, hideEndgameRoles: true, minPlayers: 6, missions: [...MISSION_TYPES], ...settings },
    players: {},
    order: [],
    phase: { type: 'lobby', id: 0, day: 0, startedAt: now, deadline: null },
    inputs: {},
    endgame: false,
    traitorChat: [],
    log: [],
    suspicions: [],
    nextPhaseId: 1,
    lastChange: now,
    missionDeck: [],
    lastMission: null,
    usedQuestions: [],
    missionSecret: null,
    objective: null,
    objectiveAchieved: null,
    canRecruit: false,
    offer: null,
    history: [],
    pot: 0,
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

function clearGame(s: GameState) {
  for (const id of s.order) {
    Object.assign(s.players[id], { alive: true, role: null, shield: false, out: null, revealedRole: null });
  }
  s.endgame = false;
  s.traitorChat = [];
  s.log = [];
  s.suspicions = [];
  s.missionDeck = [];
  s.lastMission = null;
  s.missionSecret = null;
  s.objective = null;
  s.objectiveAchieved = null;
  s.canRecruit = false;
  s.offer = null;
  s.history = [];
  s.pot = 0;
}

export function startGame(s: GameState, rng: Rng, now: number): string | null {
  if (s.phase.type !== 'lobby') return 'The game has already started.';
  const n = s.order.length;
  if (n < s.settings.minPlayers) return `Need at least ${s.settings.minPlayers} players.`;
  clearGame(s);
  const traitors = Math.min(s.settings.traitors ?? defaultTraitors(n), Math.floor((n - 1) / 2));
  for (const id of s.order) s.players[id].role = 'faithful';
  for (const id of shuffle(s.order, rng).slice(0, traitors)) s.players[id].role = 'traitor';
  setPhase(s, now, { type: 'roleReveal', day: 1 });
  return null;
}

/** Back to the lobby with the same players. */
export function resetToLobby(s: GameState, now: number) {
  clearGame(s);
  setPhase(s, now, { type: 'lobby', day: 0 });
}

// ---------- player actions ----------

export function act(s: GameState, playerId: string, input: Input, rng: Rng, now: number): string | null {
  const p = s.players[playerId];
  if (!p) return 'You are not in this game.';
  const err = apply(s, p, input, rng, now);
  if (err) return err;
  s.lastChange = now;
  tick(s, rng, now);
  return null;
}

function apply(s: GameState, p: Player, input: Input, rng: Rng, now: number): string | null {
  const ph = s.phase;
  const needAlive = () => (p.alive ? null : 'You are out of the game.');

  switch (input.kind) {
    // ----- simple per-player submissions -----
    case 'ready':
      if (!['roleReveal', 'missionBriefing', 'discussion', 'breakfast'].includes(ph.type)) return 'Nothing to be ready for.';
      return needAlive() ?? store(s, p, input);

    case 'vote':
      if (ph.type !== 'vote') return 'Voting is not open.';
      if (input.target === p.id) return "You can't vote for yourself.";
      if (!ph.candidates.includes(input.target)) return 'Not a valid choice.';
      return needAlive() ?? store(s, p, input);

    case 'night': {
      if (ph.type !== 'night') return 'It is not night.';
      const t = s.players[input.target];
      if (!t || !t.alive || t.id === p.id) return 'Not a valid choice.';
      if (p.role === 'traitor' && t.role === 'traitor') return "You can't murder a fellow Traitor.";
      if (input.recruit && (p.role !== 'traitor' || !s.canRecruit)) return "You can't recruit tonight.";
      if (p.role === 'traitor' && s.offer) return 'The offer has already been made.';
      return needAlive() ?? store(s, p, { kind: 'night', target: input.target, recruit: !!input.recruit && p.role === 'traitor' });
    }

    case 'offer': {
      if (ph.type !== 'night' || !s.offer || s.offer.target !== p.id) return 'There is no offer for you.';
      if (s.offer.response != null) return 'You have already answered.';
      s.offer.response = !!input.accept;
      return null;
    }

    case 'final':
      if (ph.type !== 'finalVote') return 'There is no final vote right now.';
      return needAlive() ?? store(s, p, input);

    // ----- missions -----
    case 'team': {
      if (ph.type !== 'mission' || ph.mission.type !== 'envelopes' || ph.mission.step !== 'team') return 'Not choosing a team now.';
      const m = ph.mission;
      if (!canControl(s, m.leader, p.id)) return 'Only the leader chooses the team.';
      const ids = [...new Set(input.ids)];
      if (ids.length !== m.teamSize || !ids.every((id) => s.players[id]?.alive)) return `Choose exactly ${m.teamSize} players.`;
      m.team = s.order.filter((id) => ids.includes(id));
      m.step = 'envelopes';
      s.inputs = {};
      return null;
    }

    case 'envelope': {
      if (ph.type !== 'mission' || ph.mission.type !== 'envelopes' || ph.mission.step !== 'envelopes') return 'No envelopes right now.';
      if (!ph.mission.team.includes(p.id)) return "You're not on the team.";
      if (input.choice === 'sabotage' && p.role !== 'traitor') return 'Only Traitors can sabotage.';
      return needAlive() ?? store(s, p, input);
    }

    case 'vaultCode': {
      if (ph.type !== 'mission' || ph.mission.type !== 'vault') return 'There is no vault right now.';
      const m = ph.mission;
      const secret = s.missionSecret as Extract<MissionSecret, { type: 'vault' }>;
      if (!canControl(s, m.keyholder, p.id)) return 'Only the Keyholder can enter the code.';
      const code = input.code;
      if (!Array.isArray(code) || code.length !== m.length || !code.every((d) => Number.isInteger(d) && d >= 0 && d <= 9))
        return `Enter ${m.length} digits.`;
      const correct = code.map((d, i) => d === secret.code[i]);
      m.attempts.push({ code, correct });
      return null;
    }

    case 'pump': {
      if (ph.type !== 'mission' || ph.mission.type !== 'balloon') return 'There is no balloon right now.';
      const m = ph.mission;
      const secret = s.missionSecret as Extract<MissionSecret, { type: 'balloon' }>;
      const current = m.order[m.turn];
      if (!canControl(s, current, p.id)) return "It's not your turn.";
      const count = Math.floor(Number(input.count));
      if (!(count >= 1 && count <= m.maxPerTurn)) return `Pump 1 to ${m.maxPerTurn} times.`;
      for (let i = 0; i < count; i++) {
        m.pumps++;
        if (m.pumps >= secret.burstAt) {
          secret.burstBy = current;
          break;
        }
      }
      m.log.push({ player: current, pumps: count });
      if (secret.burstBy == null) m.turn = nextBalloonTurn(s, m);
      return null;
    }

    case 'cash': {
      if (ph.type !== 'mission' || ph.mission.type !== 'balloon') return 'There is no balloon right now.';
      if (!p.alive) return 'You are out of the game.';
      const m = ph.mission;
      m.cashVotes = m.cashVotes.filter((id) => id !== p.id);
      if (input.on) m.cashVotes = s.order.filter((id) => id === p.id || m.cashVotes.includes(id));
      return null;
    }

    case 'answer': {
      if (ph.type !== 'mission' || ph.mission.type !== 'quiz') return 'There is no quiz right now.';
      if (ph.mission.revealed) return 'Answers are locked.';
      if (!Number.isInteger(input.option) || input.option < 0 || input.option > 3) return 'Not a valid answer.';
      return needAlive() ?? store(s, p, input);
    }

    // ----- turn-based controls -----
    case 'reveal':
    case 'next':
    case 'continue':
      if (input.step && input.step !== stepKey(ph)) return STALE_STEP;
      return input.kind === 'reveal' ? reveal(s, p) : input.kind === 'next' ? next(s, p, rng, now) : cont(s, rng, now);
  }
  return 'Unknown action.';
}

function store(s: GameState, p: Player, input: Input): null {
  s.inputs[p.id] = input;
  return null;
}

function reveal(s: GameState, p: Player): string | null {
  const ph = s.phase;
  if (ph.type === 'voteReveal') {
    if (ph.done || ph.revealed) return 'Already revealed.';
    if (!canControl(s, ph.votes[ph.cursor].voter, p.id)) return "It's not your turn.";
    ph.revealed = true;
    return null;
  }
  if (ph.type === 'banishReveal') {
    if (ph.revealed) return 'Already revealed.';
    if (!canControl(s, ph.playerId, p.id)) return 'Only the banished player can reveal their role.';
    ph.revealed = true;
    const b = s.players[ph.playerId];
    if (!ph.hidden) b.revealedRole = b.role;
    return null;
  }
  if (ph.type === 'finalReveal') {
    if (ph.done || ph.revealed) return 'Already revealed.';
    if (!canControl(s, ph.order[ph.cursor].player, p.id)) return "It's not your turn.";
    ph.revealed = true;
    return null;
  }
  return 'Nothing to reveal.';
}

function next(s: GameState, p: Player, rng: Rng, now: number): string | null {
  const ph = s.phase;
  if (ph.type === 'voteReveal') {
    if (ph.done || !ph.revealed) return 'Reveal the vote first.';
    if (!canControl(s, ph.votes[ph.cursor].voter, p.id)) return "It's not your turn.";
    ph.cursor++;
    ph.revealed = false;
    if (ph.cursor >= ph.votes.length) ph.done = true;
    return null;
  }
  if (ph.type === 'finalReveal') {
    if (ph.done || !ph.revealed) return 'Reveal first.';
    if (!canControl(s, ph.order[ph.cursor].player, p.id)) return "It's not your turn.";
    ph.cursor++;
    ph.revealed = false;
    if (ph.cursor >= ph.order.length) ph.done = true;
    return null;
  }
  if (ph.type === 'mission' && ph.mission.type === 'quiz') {
    const m = ph.mission;
    if (!m.revealed) return 'Not everyone has answered yet.';
    const secret = s.missionSecret as Extract<MissionSecret, { type: 'quiz' }>;
    if (m.index + 1 >= m.total) {
      const success = m.score >= QUIZ_PASS;
      finishMission(s, rng, now, success, `The group got ${m.score} of ${m.total} right${success ? '' : ` (needed ${QUIZ_PASS})`}.`, m.score * PRIZES.quizPerCorrect);
      return null;
    }
    m.index++;
    const q = secret.questions[m.index];
    m.question = { q: q.q, options: q.options };
    m.revealed = null;
    s.inputs = {};
    return null;
  }
  return 'Nothing to move on from.';
}

function cont(s: GameState, rng: Rng, now: number): string | null {
  const ph = s.phase;
  switch (ph.type) {
    case 'missionResult':
      setPhase(s, now, { type: 'discussion', day: ph.day });
      return null;
    case 'voteReveal':
      if (!ph.done) return 'Not everyone has revealed their vote yet.';
      if (ph.banished == null) openVote(s, now, ph.tied, true);
      else banish(s, now, ph.banished);
      return null;
    case 'banishReveal':
      if (!ph.revealed) return 'Waiting for the banished player to reveal their role.';
      afterBanishment(s, now, rng);
      return null;
    case 'finalVoteResult':
      if (ph.unanimous) finalReveal(s, rng, now);
      else setPhase(s, now, { type: 'discussion', day: ph.day });
      return null;
    case 'finalReveal':
      if (!ph.done) return 'Not everyone has revealed yet.';
      finish(s, now);
      return null;
  }
  return 'Nothing to continue.';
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

// ---------- automatic progression ----------

/** Move the game on if the current step is complete. Returns true if anything changed. */
export function tick(s: GameState, rng: Rng, now: number): boolean {
  let changed = false;
  for (let i = 0; i < 10; i++) {
    const before = s.phase.id;
    let stepped = false;
    if (s.phase.type === 'mission') stepped = progressMission(s, rng, now);
    if (s.phase.type === 'night') stepped = progressNight(s, now);
    if (s.phase.id === before && isComplete(s)) {
      advance(s, rng, now);
      stepped = true;
    }
    if (!stepped) break;
    changed = true;
  }
  return changed;
}

function isComplete(s: GameState): boolean {
  switch (s.phase.type) {
    case 'roleReveal':
    case 'missionBriefing':
    case 'discussion':
    case 'breakfast':
    case 'vote':
    case 'finalVote':
      return allActiveSubmitted(s);
    case 'night': {
      if (!allActiveSubmitted(s)) return false;
      if (s.offer) return s.offer.response != null || !present(s.players[s.offer.target]);
      return traitorsAgree(s) && !agreedPick(s)?.recruit;
    }
    default:
      return false;
  }
}

function traitorsAgree(s: GameState): boolean {
  const here = aliveWithRole(s, 'traitor').filter((t) => present(t));
  const picks = here.map((t) => s.inputs[t.id] as { target?: string; recruit?: boolean } | undefined);
  return picks.every((x) => x?.target && x.target === picks[0]?.target && !!x.recruit === !!picks[0]?.recruit);
}

/** The Traitors' shared choice tonight, once they all agree. */
function agreedPick(s: GameState): { target: string; recruit: boolean } | null {
  if (!traitorsAgree(s)) return null;
  const first = aliveWithRole(s, 'traitor').find((t) => present(t));
  const inp = first && (s.inputs[first.id] as { target?: string; recruit?: boolean } | undefined);
  return inp?.target ? { target: inp.target, recruit: !!inp.recruit } : null;
}

/** Night steps that happen automatically: making a recruitment offer once agreed. */
function progressNight(s: GameState, now: number): boolean {
  if (s.phase.type !== 'night' || s.offer || !s.canRecruit) return false;
  const choice = agreedPick(s);
  if (!choice?.recruit) return false;
  const traitorsHere = aliveWithRole(s, 'traitor').filter((t) => present(t)).length;
  s.offer = { target: choice.target, ultimatum: traitorsHere <= 1, fromCastle: false, response: null };
  s.lastChange = now;
  return true;
}

function advance(s: GameState, rng: Rng, now: number) {
  const ph = s.phase;
  const day = ph.day;
  switch (ph.type) {
    case 'roleReveal':
      return briefMission(s, rng, now, day);
    case 'missionBriefing':
      return startMission(s, rng, now, ph.mission);
    case 'discussion':
      return openVote(s, now, alive(s).map((p) => p.id), false);
    case 'vote':
      return resolveVote(s, rng, now, ph.candidates, ph.runoff);
    case 'night':
      return resolveNight(s, rng, now);
    case 'breakfast':
      return briefMission(s, rng, now, day); // breakfast already starts the new day
    case 'finalVote':
      return resolveFinalVote(s, now);
  }
}

// ---------- Round Table ----------

function openVote(s: GameState, now: number, candidates: string[], runoff: boolean) {
  setPhase(s, now, { type: 'vote', day: s.phase.day, candidates, runoff });
}

function resolveVote(s: GameState, rng: Rng, now: number, candidates: string[], runoff: boolean) {
  const voters = alive(s).map((p) => p.id);
  const target = (id: string) => (s.inputs[id] as { target?: string } | undefined)?.target;
  const votes: Vote[] = aroundTheTable(s, voters.filter((id) => target(id)), rng).map((voter) => ({ voter, target: target(voter)! }));
  const abstained = voters.filter((id) => !target(id));
  const tally: Record<string, number> = {};
  for (const v of votes) tally[v.target] = (tally[v.target] ?? 0) + 1;
  const max = Math.max(0, ...Object.values(tally));
  let tied = max === 0 ? [...candidates] : Object.keys(tally).filter((id) => tally[id] === max);
  tied = s.order.filter((id) => tied.includes(id));
  let banished: string | null = null;
  let randomPick = false;
  if (tied.length === 1) banished = tied[0];
  else if (runoff) {
    banished = pick(tied, rng);
    randomPick = true;
  }
  s.history.push({ day: s.phase.day, kind: 'vote', votes, banished, runoff });
  setPhase(s, now, {
    type: 'voteReveal',
    day: s.phase.day,
    votes,
    abstained,
    cursor: 0,
    revealed: false,
    done: votes.length === 0,
    tally,
    tied,
    banished,
    runoff,
    randomPick,
  });
}

function banish(s: GameState, now: number, id: string) {
  const p = s.players[id];
  p.alive = false;
  p.out = { how: 'banished', day: s.phase.day };
  const hidden = s.endgame && s.settings.hideEndgameRoles;
  s.log.push({ day: s.phase.day, kind: 'banished', player: id });
  setPhase(s, now, { type: 'banishReveal', day: s.phase.day, playerId: id, role: p.role, hidden, revealed: false });
}

function afterBanishment(s: GameState, now: number, rng: Rng) {
  const ph = s.phase;
  const n = alive(s).length;
  const traitors = aliveWithRole(s, 'traitor').length;
  const faithful = n - traitors;
  if (faithful === 0) return finalReveal(s, rng, now);
  if (s.endgame) {
    if (n <= 2) return finalReveal(s, rng, now);
    return setPhase(s, now, { type: 'finalVote', day: ph.day });
  }
  if (n <= endgameAt(s)) {
    s.endgame = true;
    return setPhase(s, now, { type: 'finalVote', day: ph.day });
  }
  const banishedTraitor = ph.type === 'banishReveal' && s.players[ph.playerId].role === 'traitor';
  s.canRecruit = banishedTraitor && traitors > 0;
  s.offer = null;
  setPhase(s, now, { type: 'night', day: ph.day });
  if (traitors === 0) {
    // Nobody knows how many Traitors there were, so the game goes on: the castle
    // secretly offers someone the chance to become the new Traitor.
    const target = pick(aliveWithRole(s, 'faithful'), rng).id;
    s.offer = { target, ultimatum: true, fromCastle: true, response: null };
  }
}

function endgameAt(s: GameState): number {
  return s.settings.endgameAt ?? defaultEndgameAt(s.order.length);
}

// ---------- night and breakfast ----------

function resolveNight(s: GameState, rng: Rng, now: number) {
  const faithful = aliveWithRole(s, 'faithful');
  for (const f of faithful) {
    const t = (s.inputs[f.id] as { target?: string } | undefined)?.target;
    if (t) s.suspicions.push({ day: s.phase.day, voter: f.id, target: t });
  }

  const offer = s.offer;
  s.offer = null;
  s.canRecruit = false;
  if (offer) {
    const target = s.players[offer.target];
    let murdered: string | null = null;
    if (offer.response) {
      target.role = 'traitor';
      s.traitorChat.push({ from: '', text: `${target.name} has joined the Traitors.`, at: now });
    } else {
      s.traitorChat.push({ from: '', text: `${target.name} refused the offer${offer.ultimatum ? ' and paid the price' : ''}.`, at: now });
      if (offer.ultimatum) murdered = target.id; // refusing an ultimatum is fatal, Shield or not
    }
    return toBreakfast(s, rng, now, murdered);
  }

  const traitors = aliveWithRole(s, 'traitor');
  const picks = traitors
    .map((t) => (s.inputs[t.id] as { target?: string } | undefined)?.target)
    .filter((x): x is string => !!x && s.players[x]?.alive && s.players[x].role === 'faithful');

  let target: string | null = null;
  if (picks.length) target = pick(picks, rng);
  else if (faithful.length) target = pick(faithful, rng).id;

  toBreakfast(s, rng, now, target && !s.players[target].shield ? target : null);
}

function toBreakfast(s: GameState, rng: Rng, now: number, murdered: string | null) {
  if (murdered) {
    const p = s.players[murdered];
    p.alive = false;
    p.out = { how: 'murdered', day: s.phase.day };
    s.log.push({ day: s.phase.day + 1, kind: 'murdered', player: murdered });
  } else {
    s.log.push({ day: s.phase.day + 1, kind: 'noMurder' });
  }
  for (const p of Object.values(s.players)) p.shield = false; // a Shield lasts one night

  const arrivals = shuffle(alive(s).map((p) => p.id), rng);
  setPhase(s, now, { type: 'breakfast', day: s.phase.day + 1, arrivals, murdered, stepMs: pace(s).breakfastStep });
}

// ---------- endgame ----------

function resolveFinalVote(s: GameState, now: number) {
  const choices = alive(s).map((p) => ({
    player: p.id,
    // Anyone who wasn't there to choose counts as wanting to end.
    choice: ((s.inputs[p.id] as { choice?: FinalChoice } | undefined)?.choice ?? 'end') as FinalChoice,
  }));
  const unanimous = choices.every((c) => c.choice === 'end');
  setPhase(s, now, { type: 'finalVoteResult', day: s.phase.day, choices, unanimous });
}

function finalReveal(s: GameState, rng: Rng, now: number) {
  const order = aroundTheTable(s, alive(s).map((p) => p.id), rng).map((id) => ({ player: id, role: s.players[id].role }));
  setPhase(s, now, { type: 'finalReveal', day: s.phase.day, order, cursor: 0, revealed: false, done: order.length === 0 });
}

function finish(s: GameState, now: number) {
  const traitors = aliveWithRole(s, 'traitor');
  const winner = traitors.length ? 'traitors' : 'faithful';
  const winners = (traitors.length ? traitors : aliveWithRole(s, 'faithful')).map((p) => p.id);
  setPhase(s, now, { type: 'over', day: s.phase.day, winner, winners });
}

// ---------- missions ----------

const OBJECTIVES: Record<MissionType, Objective[]> = {
  envelopes: [
    { id: 'traitorOnCleanTeam', text: 'Get a Traitor onto the team, and make sure nobody sabotages.' },
    { id: 'exactlyOneSabotage', text: 'Make sure exactly one envelope is sabotaged.' },
  ],
  vault: [
    { id: 'firstAttemptFails', text: 'Make sure the first attempt at the code is wrong.' },
    { id: 'lastAttemptOpens', text: 'Let the Vault open, but only on the final attempt.' },
  ],
  balloon: [
    { id: 'burstOnFaithful', text: 'Make the balloon burst on a Faithful player’s turn, not a Traitor’s.' },
    { id: 'cashJustOver', text: 'Let them cash in, but no more than 2 pumps past the target. Keep the prize small.' },
  ],
  quiz: [
    { id: 'q3Wrong', text: 'Make the group get question 3 wrong.' },
    { id: 'exactlyThree', text: 'Make the group score exactly 3. Just enough to pass.' },
  ],
};

function briefMission(s: GameState, rng: Rng, now: number, day: number) {
  const enabled = MISSION_TYPES.filter((m) => (s.settings.missions ?? MISSION_TYPES).includes(m));
  const pool = enabled.length ? enabled : MISSION_TYPES;
  s.missionDeck = s.missionDeck.filter((m) => pool.includes(m));
  if (!s.missionDeck.length) {
    let deck = shuffle(pool, rng);
    if (deck.length > 1 && deck[0] === s.lastMission) deck = [...deck.slice(1), deck[0]];
    s.missionDeck = deck;
  }
  const mission = s.missionDeck.shift()!;
  s.lastMission = mission;
  s.objective = rng() < 0.5 ? pick(OBJECTIVES[mission], rng) : null;
  s.objectiveAchieved = null;
  s.missionSecret = null;
  setPhase(s, now, { type: 'missionBriefing', day, mission });
}

function startMission(s: GameState, rng: Rng, now: number, type: MissionType) {
  const living = alive(s).map((p) => p.id);
  const n = living.length;
  let mission: MissionPublic;
  switch (type) {
    case 'envelopes': {
      const teamSize = Math.min(n - 1, n <= 6 ? 2 : n <= 9 ? 3 : 4);
      mission = { type, step: 'team', leader: pick(living, rng), teamSize, team: [] };
      s.missionSecret = { type };
      break;
    }
    case 'vault': {
      const length = n >= 10 ? 5 : 4;
      const code = Array.from({ length }, () => Math.floor(rng() * 10));
      const holders: string[][] = Array.from({ length }, () => []);
      shuffle(living, rng).forEach((id, i) => holders[i % length].push(id));
      mission = { type, length, keyholder: pick(living, rng), maxAttempts: VAULT_ATTEMPTS, attempts: [] };
      s.missionSecret = { type, code, holders };
      break;
    }
    case 'balloon': {
      const target = BALLOON_TARGET;
      const burstAt = target + 2 + Math.floor(rng() * 15); // 12 to 26 pumps
      const hints: Record<string, [number, number]> = {};
      for (const id of living) {
        if (s.players[id].role === 'traitor') hints[id] = [burstAt, burstAt];
        else {
          // A range containing the burst point, placed differently for each player.
          const width = 6 + Math.floor(rng() * 5);
          const lo = Math.max(target - 2, burstAt - Math.floor(rng() * (width + 1)));
          hints[id] = [lo, lo + width];
        }
      }
      const order = aroundTheTable(s, living, rng);
      mission = {
        type,
        order,
        turn: 0,
        pumps: 0,
        target,
        pumpValue: PRIZES.balloonPerPump,
        maxPerTurn: BALLOON_MAX_PER_TURN,
        log: [],
        cashVotes: [],
      };
      s.missionSecret = { type, burstAt, hints, burstBy: null };
      break;
    }
    case 'quiz': {
      let pool = QUESTIONS.map((_, i) => i).filter((i) => !s.usedQuestions.includes(i));
      if (pool.length < QUIZ_LENGTH) {
        s.usedQuestions = [];
        pool = QUESTIONS.map((_, i) => i);
      }
      const chosen = shuffle(pool, rng).slice(0, QUIZ_LENGTH);
      s.usedQuestions.push(...chosen);
      // Shuffle each question's options so the answer isn't always in the same place.
      const questions = chosen.map((i) => {
        const q = QUESTIONS[i];
        const order = shuffle([0, 1, 2, 3], rng);
        return { q: q.q, options: order.map((o) => q.options[o]), answer: order.indexOf(q.answer) };
      });
      mission = {
        type,
        index: 0,
        total: questions.length,
        question: { q: questions[0].q, options: questions[0].options },
        revealed: null,
        score: 0,
      };
      s.missionSecret = { type, questions, results: [] };
      break;
    }
  }
  setPhase(s, now, { type: 'mission', day: s.phase.day, mission });
}

/** The next player round the table who is still here (skipping anyone away). */
function nextBalloonTurn(s: GameState, m: Extract<MissionPublic, { type: 'balloon' }>): number {
  for (let step = 1; step <= m.order.length; step++) {
    const i = (m.turn + step) % m.order.length;
    const p = s.players[m.order[i]];
    if (p.alive && present(p)) return i;
  }
  return (m.turn + 1) % m.order.length;
}

/** Mission steps that happen automatically. Returns true if anything changed. */
function progressMission(s: GameState, rng: Rng, now: number): boolean {
  const ph = s.phase;
  if (ph.type !== 'mission') return false;
  const m = ph.mission;
  const secret = s.missionSecret;

  if (m.type === 'envelopes' && m.step === 'envelopes' && allSubmitted(s, m.team)) {
    const sabotages = m.team.filter((id) => (s.inputs[id] as { choice?: string } | undefined)?.choice === 'sabotage').length;
    finishMission(
      s,
      rng,
      now,
      sabotages === 0,
      sabotages === 0 ? 'Every envelope said Succeed.' : `${sabotages} envelope${sabotages === 1 ? ' was' : 's were'} sabotaged.`,
      sabotages === 0 ? PRIZES.envelopes : 0,
      { sabotages },
    );
    return true;
  }

  if (m.type === 'vault') {
    const last = m.attempts[m.attempts.length - 1];
    if (last?.correct.every(Boolean)) {
      finishMission(s, rng, now, true, `The Vault opened on attempt ${m.attempts.length} of ${m.maxAttempts}.`, PRIZES.vault[m.attempts.length - 1] ?? 0);
      return true;
    }
    if (m.attempts.length >= m.maxAttempts) {
      const code = (secret as Extract<MissionSecret, { type: 'vault' }>).code.join('');
      finishMission(s, rng, now, false, `The Vault stayed locked. The code was ${code}.`, 0);
      return true;
    }
  }

  if (m.type === 'balloon' && secret?.type === 'balloon') {
    if (secret.burstBy) {
      finishMission(s, rng, now, false, `POP! The balloon burst on ${s.players[secret.burstBy].name}’s turn, at ${m.pumps} pumps.`, 0);
      return true;
    }
    const voters = alive(s).filter((p) => present(p)).map((p) => p.id);
    const votes = m.cashVotes.filter((id) => voters.includes(id)).length;
    if (voters.length && votes > voters.length / 2) {
      const banked = m.pumps * m.pumpValue;
      const success = m.pumps >= m.target;
      finishMission(
        s,
        rng,
        now,
        success,
        `Cashed in at ${m.pumps} pumps${success ? '' : `, short of the ${m.target} needed`}. It would have burst at ${secret.burstAt}.`,
        banked,
      );
      return true;
    }
  }

  if (m.type === 'quiz' && !m.revealed && secret?.type === 'quiz' && allActiveSubmitted(s)) {
    const q = secret.questions[m.index];
    const answers: Record<string, number> = {};
    for (const p of alive(s)) {
      const a = s.inputs[p.id];
      if (a?.kind === 'answer') answers[p.id] = a.option;
    }
    const counts = [0, 0, 0, 0];
    for (const a of Object.values(answers)) counts[a]++;
    const max = Math.max(...counts);
    const top = counts.map((c, i) => (c === max && max > 0 ? i : -1)).filter((i) => i >= 0);
    const majority = top.length ? pick(top, rng) : null;
    const groupCorrect = majority === q.answer;
    secret.results.push(groupCorrect);
    if (groupCorrect) m.score++;
    m.revealed = { answers, majority, correct: q.answer, groupCorrect, randomTieBreak: top.length > 1 };
    return true;
  }
  return false;
}

function formatSeconds(ms: number) {
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function finishMission(
  s: GameState,
  rng: Rng,
  now: number,
  success: boolean,
  summary: string,
  potGain: number,
  extra: { sabotages?: number } = {},
) {
  const ph = s.phase;
  if (ph.type !== 'mission') return;
  const m = ph.mission;
  const secret = s.missionSecret;
  let achieved = false;
  switch (s.objective?.id) {
    case 'traitorOnCleanTeam':
      achieved = m.type === 'envelopes' && m.team.some((id) => s.players[id].role === 'traitor') && extra.sabotages === 0;
      break;
    case 'exactlyOneSabotage':
      achieved = extra.sabotages === 1;
      break;
    case 'firstAttemptFails':
      achieved = m.type === 'vault' && !!m.attempts[0] && !m.attempts[0].correct.every(Boolean);
      break;
    case 'lastAttemptOpens':
      achieved = m.type === 'vault' && success && m.attempts.length === m.maxAttempts;
      break;
    case 'burstOnFaithful':
      achieved = secret?.type === 'balloon' && !!secret.burstBy && s.players[secret.burstBy].role === 'faithful';
      break;
    case 'cashJustOver':
      achieved = m.type === 'balloon' && success && m.pumps <= m.target + 2;
      break;
    case 'q3Wrong':
      achieved = secret?.type === 'quiz' && secret.results[2] === false;
      break;
    case 'exactlyThree':
      achieved = m.type === 'quiz' && m.score === 3;
      break;
  }
  s.objectiveAchieved = s.objective ? achieved : null;
  s.history.push({
    day: ph.day,
    kind: 'mission',
    mission: m.type,
    success,
    summary,
    objective: s.objective?.text ?? null,
    objectiveAchieved: s.objectiveAchieved,
    potGain,
  });
  s.pot += potGain;
  const shieldGiven = success && !achieved;
  if (shieldGiven) pick(alive(s), rng).shield = true;
  setPhase(s, now, { type: 'missionResult', day: ph.day, mission: m.type, success, shieldGiven, summary, potGain });
}

// ---------- per-player view ----------

export function viewFor(s: GameState, playerId: string | null): View {
  const over = s.phase.type === 'over';
  const me = playerId ? s.players[playerId] : undefined;
  const isTraitor = !!me && me.role === 'traitor';

  const view: View = {
    code: s.code,
    settings: s.settings,
    pot: s.pot,
    phase: publicPhase(s),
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

  const ph = s.phase;
  const secret = s.missionSecret;
  if (me && view.me && ph.type === 'mission') {
    if (secret?.type === 'vault' && secret.holders.some((ids) => ids.includes(me.id))) {
      view.me.vaultDigits = secret.holders
        .map((ids, position) => ({ ids, position }))
        .filter((h) => h.ids.includes(me.id))
        .map(({ position }) => {
          const digit = secret.code[position];
          // Traitors get a believable wrong digit they could give out instead.
          const fake = isTraitor ? (digit + 1 + (hashStr(me.id + position + s.phase.id) % 9)) % 10 : undefined;
          return { position, digit, fake };
        });
    }
    if (secret?.type === 'balloon' && secret.hints[me.id]) view.me.balloonHint = secret.hints[me.id];
  }

  if (isTraitor) {
    const team = s.order.filter((id) => s.players[id].role === 'traitor');
    const picks: Record<string, string> = {};
    if (ph.type === 'night') {
      for (const id of team) {
        const inp = s.inputs[id];
        if (inp?.kind === 'night') picks[id] = inp.target;
      }
    }
    view.traitor = {
      team,
      picks,
      chat: s.traitorChat,
      objective: s.objective ? { ...s.objective, achieved: s.objectiveAchieved } : null,
    };
    if (ph.type === 'mission' && ph.mission.type === 'quiz' && secret?.type === 'quiz') {
      view.traitor.quizAnswer = secret.questions[ph.mission.index].answer;
    }
    if (ph.type === 'night') {
      view.traitor.canRecruit = s.canRecruit;
      if (s.offer && !s.offer.fromCastle) view.traitor.offer = { target: s.offer.target, ultimatum: s.offer.ultimatum, response: s.offer.response };
    }
  }
  if (me && view.me && ph.type === 'night' && s.offer?.target === me.id) {
    view.me.offer = { ultimatum: s.offer.ultimatum, fromCastle: s.offer.fromCastle, response: s.offer.response };
  }
  if (over) {
    view.suspicions = s.suspicions;
    view.history = s.history;
  }
  return view;
}

/** The phase with anything not yet revealed taken out. */
function publicPhase(s: GameState): Phase {
  const ph = s.phase;
  if (ph.type === 'voteReveal' && !ph.done) {
    const shown = ph.cursor + (ph.revealed ? 1 : 0);
    return {
      ...ph,
      votes: ph.votes.map((v, i) => (i < shown ? v : { voter: v.voter, target: '' })),
      tally: {},
      tied: [],
      banished: null,
      randomPick: false,
    };
  }
  if (ph.type === 'banishReveal' && (!ph.revealed || ph.hidden)) return { ...ph, role: null };
  if (ph.type === 'finalReveal') {
    const shown = ph.cursor + (ph.revealed ? 1 : 0);
    return { ...ph, order: ph.order.map((o, i) => (i < shown ? o : { player: o.player, role: null })) };
  }
  return ph;
}

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---------- presence ----------

/** Apply who is currently connected. Bots are always present. */
/** How long someone who drops out (e.g. their phone locked) still counts as here. */
export const PRESENCE_GRACE_MS = 2 * 60 * 1000;

/**
 * Apply who is here. Phones write `true` while connected and the time they left
 * when they disconnect, so a briefly locked phone isn't skipped straight away.
 * Bots are always present.
 */
export function applyPresence(s: GameState, presence: Record<string, boolean | number>, now: number) {
  for (const id of s.order) {
    const p = s.players[id];
    if (p.bot) continue;
    const v = presence[id];
    p.connected = v === true || (typeof v === 'number' && now - v < PRESENCE_GRACE_MS);
  }
}

// ---------- bots (for testing with fewer real people) ----------

/** Let any bot whose "thinking time" has passed make its move. Returns true if anything changed. */
export function runBots(s: GameState, rng: Rng, now: number): boolean {
  let changed = false;
  for (let i = 0; i < 60; i++) {
    const move = nextBotMove(s, rng, now);
    if (!move) break;
    if (act(s, move.bot, move.input, rng, now)) break; // error: stop rather than loop
    changed = true;
  }
  return changed;
}

function botReady(s: GameState, botId: string, now: number, slow = 1): boolean {
  const { botMin, botSpread } = pace(s);
  const delay = (botMin + (hashStr(botId + s.phase.id + s.lastChange) % botSpread)) * slow;
  return now >= s.lastChange + delay;
}

function nextBotMove(s: GameState, rng: Rng, now: number): { bot: string; input: Input } | null {
  const ph = s.phase;
  const bots = alive(s).filter((p) => p.bot);
  const humansHere = s.order.some((id) => !s.players[id].bot && s.players[id].connected);
  const anyBot = s.order.map((id) => s.players[id]).find((p) => p.bot);

  // Turn-based reveals where it's a bot's turn.
  const speaker =
    ph.type === 'voteReveal' && !ph.done
      ? ph.votes[ph.cursor].voter
      : ph.type === 'finalReveal' && !ph.done
        ? ph.order[ph.cursor].player
        : ph.type === 'banishReveal' && !ph.revealed
          ? ph.playerId
          : null;
  if (speaker && s.players[speaker].bot && botReady(s, speaker, now, 1.5)) {
    const revealed = 'revealed' in ph && ph.revealed;
    return { bot: speaker, input: { kind: revealed ? 'next' : 'reveal' } };
  }

  // With no humans around (simulations), bots also press Continue.
  if (!humansHere && anyBot && botReady(s, anyBot.id, now)) {
    const canContinue =
      ph.type === 'missionResult' ||
      ph.type === 'finalVoteResult' ||
      (ph.type === 'voteReveal' && ph.done) ||
      (ph.type === 'banishReveal' && ph.revealed) ||
      (ph.type === 'finalReveal' && ph.done);
    if (canContinue) return { bot: anyBot.id, input: { kind: 'continue' } };
    if (ph.type === 'mission' && ph.mission.type === 'quiz' && ph.mission.revealed) return { bot: anyBot.id, input: { kind: 'next' } };
  }

  for (const bot of bots) {
    if (!botReady(s, bot.id, now)) continue;
    const input = botInput(s, bot, rng, now);
    if (input) return { bot: bot.id, input };
  }
  return null;
}

function botInput(s: GameState, bot: Player, rng: Rng, now: number): Input | null {
  const ph = s.phase;
  const others = alive(s).filter((p) => p.id !== bot.id);
  const traitor = bot.role === 'traitor';
  const has = !!s.inputs[bot.id];
  switch (ph.type) {
    case 'roleReveal':
    case 'missionBriefing':
    case 'discussion':
    case 'breakfast':
      return has ? null : { kind: 'ready' };
    case 'vote': {
      if (has) return null;
      const c = ph.candidates.filter((id) => id !== bot.id);
      return c.length ? { kind: 'vote', target: pick(c, rng) } : null;
    }
    case 'night': {
      if (s.offer?.target === bot.id && s.offer.response == null) {
        return { kind: 'offer', accept: rng() < (s.offer.ultimatum ? 0.8 : 0.6) };
      }
      if (traitor) {
        if (s.offer) return null;
        // Go along with a fellow Traitor's pick if there is one (a human's first).
        const existing = aliveWithRole(s, 'traitor')
          .filter((t) => t.id !== bot.id)
          .sort((a, b) => Number(a.bot) - Number(b.bot))
          .map((t) => s.inputs[t.id])
          .find((x): x is { kind: 'night'; target: string; recruit?: boolean } => x?.kind === 'night');
        const mine = s.inputs[bot.id] as { target?: string; recruit?: boolean } | undefined;
        if (existing && (mine?.target !== existing.target || !!mine?.recruit !== !!existing.recruit))
          return { kind: 'night', target: existing.target, recruit: existing.recruit };
        if (has) return null;
        const targets = others.filter((p) => p.role !== 'traitor');
        const recruit = s.canRecruit && hashStr(bot.id + ph.id) % 3 === 0;
        return targets.length ? { kind: 'night', target: pick(targets, rng).id, recruit } : null;
      }
      return has || !others.length ? null : { kind: 'night', target: pick(others, rng).id };
    }
    case 'finalVote':
      return has ? null : { kind: 'final', choice: rng() < 0.7 ? 'end' : 'banish' };
    case 'mission': {
      const m = ph.mission;
      const secret = s.missionSecret;
      if (m.type === 'envelopes') {
        if (m.step === 'team' && m.leader === bot.id) {
          return { kind: 'team', ids: shuffle(alive(s).map((p) => p.id), rng).slice(0, m.teamSize) };
        }
        if (m.step === 'envelopes' && m.team.includes(bot.id) && !has) {
          return { kind: 'envelope', choice: traitor && rng() < 0.5 ? 'sabotage' : 'succeed' };
        }
      }
      if (m.type === 'vault' && m.keyholder === bot.id && secret?.type === 'vault') {
        const code = secret.code.map((d) => (rng() < 0.85 ? d : Math.floor(rng() * 10)));
        return { kind: 'vaultCode', code };
      }
      if (m.type === 'balloon' && secret?.type === 'balloon') {
        const [lo, hi] = secret.hints[bot.id] ?? [m.target, m.target + 8];
        // Cash-in votes, reconsidered whenever the balloon changes.
        const wantCash = traitor ? m.pumps >= hi - 1 && rng() < 0.3 : m.pumps >= m.target && m.pumps + 2 >= lo;
        if (wantCash !== m.cashVotes.includes(bot.id)) return { kind: 'cash', on: wantCash };
        if (m.order[m.turn] === bot.id) {
          if (traitor) {
            const toBurst = secret.burstAt - m.pumps;
            // Sometimes go for the burst, otherwise pump gently to look innocent.
            if (toBurst <= m.maxPerTurn && hashStr(bot.id + ph.id) % 2 === 0) return { kind: 'pump', count: toBurst };
            return { kind: 'pump', count: Math.max(1, Math.min(m.maxPerTurn, toBurst - 1)) };
          }
          const safe = lo - 1 - m.pumps;
          return { kind: 'pump', count: Math.max(1, Math.min(m.maxPerTurn, safe)) };
        }
        return null;
      }
      if (m.type === 'quiz' && !m.revealed && !has && secret?.type === 'quiz') {
        const right = secret.questions[m.index].answer;
        const correct = traitor ? rng() < 0.4 : rng() < 0.75;
        return { kind: 'answer', option: correct ? right : (right + 1 + Math.floor(rng() * 3)) % 4 };
      }
      return null;
    }
    default:
      return null;
  }
}
