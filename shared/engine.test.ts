import { describe, expect, it } from 'vitest';
import { act, addPlayer, createGame, runBots, setHost, startGame, tick, traitorChat, viewFor, whisper } from './engine.ts';
import type { GameState, MissionType, Phase } from './types.ts';
import { stepKey } from './names.ts';

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function botGame(n: number, seed: number) {
  const rng = seeded(seed);
  let now = 1_000_000;
  const s = createGame('TEST', now, { quick: true });
  for (let i = 0; i < n; i++) addPlayer(s, { id: `p${i}`, name: `P${i}`, token: '', bot: true }, now);
  expect(startGame(s, rng, now)).toBeNull();
  const seen = new Set<string>();
  const missions = new Set<MissionType>();
  for (let i = 0; i < 40000 && s.phase.type !== 'over'; i++) {
    now += 250;
    runBots(s, rng, now);
    tick(s, rng, now);
    seen.add(s.phase.type);
    if (s.phase.type === 'missionResult') missions.add(s.phase.mission);
  }
  return { s, seen, missions };
}

/** Fresh game with human (non-bot) players, all connected. */
function humanGame(n: number, seed = 1) {
  const rng = seeded(seed);
  const s = createGame('TEST', 0, { quick: true });
  for (let i = 0; i < n; i++) addPlayer(s, { id: `p${i}`, name: `P${i}`, token: '' }, 0);
  startGame(s, rng, 0);
  return { s, rng };
}

const phase = (s: GameState) => s.phase as Phase;

/** Everyone still in presses the shared "move on" button until it moves on. */
function moveOn(s: GameState, rng: () => number, kind: 'continue' | 'next' = 'continue') {
  const key = stepKey(s.phase);
  for (const id of s.order) {
    if (stepKey(s.phase) !== key) break;
    if (s.players[id].alive) act(s, id, { kind }, rng, 0);
  }
}

describe('full games with bots', () => {
  for (const n of [6, 7, 8, 9, 12, 15]) {
    it(`finishes with ${n} players`, () => {
      for (let seed = 1; seed <= 20; seed++) {
        const { s } = botGame(n, seed);
        expect(s.phase.type, `seed ${seed}`).toBe('over');
        if (s.phase.type !== 'over') return;
        const alive = Object.values(s.players).filter((p) => p.alive);
        const traitorsAlive = alive.filter((p) => p.role === 'traitor');
        expect(s.phase.winner).toBe(traitorsAlive.length ? 'traitors' : 'faithful');
        expect([...s.phase.winners].sort()).toEqual((traitorsAlive.length ? traitorsAlive : alive).map((p) => p.id).sort());
      }
    });
  }

  it('visits every phase and plays every mission', () => {
    const phases = new Set<string>();
    const missions = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const g = botGame(12, seed);
      g.seen.forEach((t) => phases.add(t));
      g.missions.forEach((m) => missions.add(m));
    }
    for (const t of ['roleReveal', 'missionBriefing', 'mission', 'missionResult', 'discussion', 'vote', 'voteReveal', 'banishReveal', 'night', 'breakfast', 'finalVote', 'finalVoteResult', 'finalReveal', 'over'])
      expect(phases, t).toContain(t);
    expect([...missions].sort()).toEqual(['balloon', 'envelopes', 'quiz', 'vault']);
  });
});

describe('secrecy', () => {
  it('faithful views never include the traitor list or roles of others', () => {
    const { s } = humanGame(8, 7);
    const faithful = Object.values(s.players).find((p) => p.role === 'faithful')!;
    const v = viewFor(s, faithful.id);
    expect(v.traitor).toBeUndefined();
    expect(v.players.every((p) => p.revealedRole === null)).toBe(true);
    const traitor = Object.values(s.players).find((p) => p.role === 'traitor')!;
    expect(viewFor(s, traitor.id).traitor?.team.length).toBe(2);
  });
});

describe('Round Table: going round the table', () => {
  function toVoteReveal() {
    const { s, rng } = humanGame(6, 3);
    s.phase = { ...s.phase, type: 'discussion' } as Phase;
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'ready' }, rng, 0);
    expect(phase(s).type).toBe('vote');
    // 4 votes for p0, 2 for p1
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'vote', target: i === 0 ? 'p1' : i < 5 ? 'p0' : 'p1' }, rng, 0);
    return { s, rng };
  }

  it('reveals votes one speaker at a time, only by that speaker', () => {
    const { s, rng } = toVoteReveal();
    const ph = phase(s);
    if (ph.type !== 'voteReveal') throw new Error('expected voteReveal');
    expect(ph.votes).toHaveLength(6);
    const first = ph.votes[0].voter;
    const someoneElse = ph.votes[1].voter;

    // Nothing is visible before the first reveal, and the result is hidden.
    const before = viewFor(s, someoneElse).phase;
    if (before.type !== 'voteReveal') throw new Error();
    expect(before.votes.every((v) => v.target === '')).toBe(true);
    expect(before.banished).toBeNull();

    expect(act(s, someoneElse, { kind: 'reveal' }, rng, 0)).toMatch(/not your turn/);
    expect(act(s, first, { kind: 'next' }, rng, 0)).toMatch(/Reveal/);
    expect(act(s, first, { kind: 'reveal' }, rng, 0)).toBeNull();
    const after = viewFor(s, someoneElse).phase;
    if (after.type !== 'voteReveal') throw new Error();
    expect(after.votes[0].target).not.toBe('');
    expect(after.votes[1].target).toBe('');

    expect(act(s, first, { kind: 'continue' }, rng, 0)).toMatch(/Not everyone/);
    for (let i = 0; i < 6; i++) {
      const p = phase(s);
      if (p.type !== 'voteReveal') throw new Error();
      const speaker = p.votes[p.cursor].voter;
      if (!p.revealed) act(s, speaker, { kind: 'reveal' }, rng, 0);
      expect(act(s, speaker, { kind: 'next' }, rng, 0)).toBeNull();
    }
    const done = phase(s);
    if (done.type !== 'voteReveal') throw new Error();
    expect(done.done).toBe(true);
    expect(viewFor(s, 'p3').phase).toMatchObject({ banished: 'p0' });

    // Moving on needs more than half of the players.
    act(s, 'p3', { kind: 'continue' }, rng, 0);
    act(s, 'p3', { kind: 'continue' }, rng, 0);
    expect(phase(s).type).toBe('voteReveal');
    expect(viewFor(s, 'p1').moveOn).toEqual({ ids: ['p3'], needed: 4 });
    moveOn(s, rng);
    expect(phase(s)).toMatchObject({ type: 'banishReveal', playerId: 'p0', revealed: false });
    expect(viewFor(s, 'p3').phase).toMatchObject({ role: null });
    expect(act(s, 'p3', { kind: 'reveal' }, rng, 0)).toMatch(/Only the banished/);
    expect(act(s, 'p3', { kind: 'continue' }, rng, 0)).toMatch(/Waiting/);
    // The banished player (now out) reveals their own role.
    expect(act(s, 'p0', { kind: 'reveal' }, rng, 0)).toBeNull();
    expect(viewFor(s, 'p3').phase).toMatchObject({ role: s.players.p0.role });
    expect(s.players.p0.revealedRole).toBe(s.players.p0.role);
  });

  it("anyone can press for a speaker who's away", () => {
    const { s, rng } = toVoteReveal();
    const ph = phase(s);
    if (ph.type !== 'voteReveal') throw new Error();
    const first = ph.votes[0].voter;
    const other = ph.votes[1].voter;
    s.players[first].connected = false;
    expect(act(s, other, { kind: 'reveal' }, rng, 0)).toBeNull();
  });

  it('a tie goes to a runoff between the tied players', () => {
    const { s, rng } = humanGame(6, 3);
    s.phase = { ...s.phase, type: 'discussion' } as Phase;
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'ready' }, rng, 0);
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'vote', target: i === 0 || i >= 4 ? 'p1' : 'p0' }, rng, 0);
    let ph = phase(s);
    if (ph.type !== 'voteReveal') throw new Error();
    for (const v of ph.votes) {
      act(s, v.voter, { kind: 'reveal' }, rng, 0);
      act(s, v.voter, { kind: 'next' }, rng, 0);
    }
    ph = phase(s);
    if (ph.type !== 'voteReveal') throw new Error();
    expect(ph.banished).toBeNull();
    expect(ph.tied).toEqual(['p0', 'p1']);
    moveOn(s, rng);
    expect(phase(s)).toMatchObject({ type: 'vote', candidates: ['p0', 'p1'], runoff: true });
  });

  it('waits for everyone with no timer, but not for players who are away', () => {
    const { s, rng } = humanGame(6, 3);
    s.phase = { ...s.phase, type: 'discussion' } as Phase;
    for (let i = 0; i < 5; i++) act(s, `p${i}`, { kind: 'ready' }, rng, 0);
    tick(s, rng, 10_000_000);
    expect(phase(s).type).toBe('discussion');
    s.players.p5.connected = false;
    tick(s, rng, 0);
    expect(phase(s).type).toBe('vote');
  });
});

describe('night', () => {
  it('a shield blocks the murder', () => {
    const { s, rng } = humanGame(6, 5);
    const traitors = Object.values(s.players).filter((p) => p.role === 'traitor');
    const victim = Object.values(s.players).find((p) => p.role === 'faithful')!;
    victim.shield = true;
    s.phase = { ...s.phase, type: 'night' } as Phase;
    for (const p of Object.values(s.players))
      act(s, p.id, { kind: 'night', target: p.role === 'traitor' ? victim.id : traitors[0].id }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'breakfast', murdered: null });
    expect(victim.alive).toBe(true);
    expect(victim.shield).toBe(false);
  });

  it("traitors can't target each other or themselves", () => {
    const { s, rng } = humanGame(6, 9);
    const [a, b] = Object.values(s.players).filter((p) => p.role === 'traitor');
    s.phase = { ...s.phase, type: 'night' } as Phase;
    expect(act(s, a.id, { kind: 'night', target: b.id }, rng, 0)).toMatch(/fellow/);
    expect(act(s, a.id, { kind: 'night', target: a.id }, rng, 0)).toMatch(/valid/);
  });
});

describe('missions', () => {
  /** Get a human game to a specific mission's play phase. */
  function toMission(type: MissionType, seed = 11, objective: string | null = null) {
    const { s, rng } = humanGame(8, seed);
    s.missionDeck = [type];
    for (const id of s.order) act(s, id, { kind: 'ready' }, rng, 0); // role reveal → briefing
    expect(phase(s)).toMatchObject({ type: 'missionBriefing', mission: type });
    s.objective = objective ? { id: objective, text: '' } : null;
    for (const id of s.order) act(s, id, { kind: 'ready' }, rng, 0); // briefing → mission
    expect(phase(s).type).toBe('mission');
    return { s, rng };
  }
  const shields = (s: GameState) => Object.values(s.players).filter((p) => p.shield).length;

  it('Sealed Envelopes: leader picks, only Traitors can sabotage, count is revealed', () => {
    const { s, rng } = toMission('envelopes');
    const ph = phase(s);
    if (ph.type !== 'mission' || ph.mission.type !== 'envelopes') throw new Error();
    const leader = ph.mission.leader;
    const notLeader = s.order.find((id) => id !== leader)!;
    const traitor = s.order.find((id) => s.players[id].role === 'traitor')!;
    const faithful = s.order.filter((id) => s.players[id].role === 'faithful');
    expect(ph.mission.teamSize).toBe(4); // 8 players: half the table
    const team = [traitor, faithful[0], faithful[1], faithful[2]];
    expect(act(s, notLeader, { kind: 'team', ids: team }, rng, 0)).toMatch(/leader/);
    expect(act(s, leader, { kind: 'team', ids: team.slice(0, 3) }, rng, 0)).toMatch(/exactly 4/);
    expect(act(s, leader, { kind: 'team', ids: team }, rng, 0)).toBeNull();
    expect(act(s, faithful[0], { kind: 'envelope', choice: 'sabotage' }, rng, 0)).toMatch(/Only Traitors/);
    for (const id of faithful.slice(0, 3)) act(s, id, { kind: 'envelope', choice: 'succeed' }, rng, 0);
    act(s, traitor, { kind: 'envelope', choice: 'sabotage' }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'missionResult', success: false, shieldGiven: false, summary: '1 envelope was sabotaged.', potGain: 500 });
    expect(shields(s)).toBe(0);
  });

  it('The Vault: each player gets digits, Traitors get a fake, 3 attempts', () => {
    const { s, rng } = toMission('vault');
    const ph = phase(s);
    if (ph.type !== 'mission' || ph.mission.type !== 'vault') throw new Error();
    const secret = s.missionSecret;
    if (secret?.type !== 'vault') throw new Error();
    for (const id of s.order) expect(viewFor(s, id).me?.vaultDigits?.length).toBeGreaterThan(0);
    const traitor = s.order.find((id) => s.players[id].role === 'traitor')!;
    const faithful = s.order.find((id) => s.players[id].role === 'faithful')!;
    const td = viewFor(s, traitor).me!.vaultDigits![0];
    expect(td.fake).toBeDefined();
    expect(td.fake).not.toBe(td.digit);
    expect(viewFor(s, faithful).me!.vaultDigits![0].fake).toBeUndefined();
    expect(JSON.stringify(viewFor(s, null))).not.toContain(secret.code.join(''));

    const key = ph.mission.keyholder;
    const wrong = secret.code.map((d) => (d + 1) % 10);
    expect(act(s, key, { kind: 'vaultCode', code: wrong }, rng, 0)).toBeNull();
    const after = phase(s);
    if (after.type !== 'mission' || after.mission.type !== 'vault') throw new Error();
    expect(after.mission.attempts[0].correct.every((c) => !c)).toBe(true);
    act(s, key, { kind: 'vaultCode', code: secret.code }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'missionResult', success: true, shieldGiven: true });
    expect(shields(s)).toBe(1);
  });

  it('The Vault: every box is shared by at least two players, and everyone holds one', () => {
    for (let n = 3; n <= 15; n++) {
      const rng = seeded(n);
      const s = createGame('TEST', 0, { missions: ['vault'], minPlayers: 3 });
      for (let i = 0; i < n; i++) addPlayer(s, { id: `p${i}`, name: `P${i}`, token: '' }, 0);
      startGame(s, rng, 0);
      for (const id of s.order) act(s, id, { kind: 'ready' }, rng, 0); // role reveal
      for (const id of s.order) act(s, id, { kind: 'ready' }, rng, 0); // briefing
      const secret = s.missionSecret;
      if (secret?.type !== 'vault') throw new Error(`n=${n}: ${phase(s).type}`);
      expect(secret.code.length, `n=${n}`).toBe(Math.max(3, Math.min(5, Math.floor(n / 2))));
      for (const ids of secret.holders) expect(new Set(ids).size, `n=${n}`).toBeGreaterThanOrEqual(2);
      for (const id of s.order) expect(secret.holders.some((ids) => ids.includes(id)), `n=${n} ${id}`).toBe(true);
    }
  });

  it('The Vault: a completed secret objective means no Shield even on success', () => {
    const { s, rng } = toMission('vault', 11, 'firstAttemptFails');
    const ph = phase(s);
    if (ph.type !== 'mission' || ph.mission.type !== 'vault' || s.missionSecret?.type !== 'vault') throw new Error();
    const code = s.missionSecret.code;
    act(s, ph.mission.keyholder, { kind: 'vaultCode', code: code.map((d) => (d + 1) % 10) }, rng, 0);
    act(s, ph.mission.keyholder, { kind: 'vaultCode', code }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'missionResult', success: true, shieldGiven: false });
    expect(s.objectiveAchieved).toBe(true);
    const traitor = s.order.find((id) => s.players[id].role === 'traitor')!;
    expect(viewFor(s, traitor).traitor?.objective?.achieved).toBe(true);
  });

  it('The Balloon: turns go round, Traitors know the burst point, Faithful get a range', () => {
    const { s, rng } = toMission('balloon');
    const ph = phase(s);
    if (ph.type !== 'mission' || ph.mission.type !== 'balloon' || s.missionSecret?.type !== 'balloon') throw new Error();
    const burstAt = s.missionSecret.burstAt;
    const traitor = s.order.find((id) => s.players[id].role === 'traitor')!;
    const faithful = s.order.find((id) => s.players[id].role === 'faithful')!;
    expect(viewFor(s, traitor).me!.balloonHint).toEqual([burstAt, burstAt]);
    const [lo, hi] = viewFor(s, faithful).me!.balloonHint!;
    expect(lo).toBeLessThanOrEqual(burstAt);
    expect(hi).toBeGreaterThanOrEqual(burstAt);
    expect(hi).toBeGreaterThan(lo);
    expect(JSON.stringify(viewFor(s, null))).not.toContain('burstAt');

    const first = ph.mission.order[0];
    const second = ph.mission.order[1];
    expect(act(s, second, { kind: 'pump', count: 1 }, rng, 0)).toBe("It's not your turn.");
    expect(act(s, first, { kind: 'pump', count: 4 }, rng, 0)).toBe('Pump 1 to 3 times.');
    expect(act(s, first, { kind: 'pump', count: 3 }, rng, 0)).toBeNull();
    expect(phase(s)).toMatchObject({ mission: { pumps: 3, turn: 1 } });
  });

  it('The Balloon: bursting fails it and adds nothing to the pot', () => {
    const { s, rng } = toMission('balloon');
    const burstAt = (s.missionSecret as { burstAt: number }).burstAt;
    for (let i = 0; i < 40 && phase(s).type === 'mission'; i++) {
      const ph = phase(s);
      if (ph.type !== 'mission' || ph.mission.type !== 'balloon') break;
      act(s, ph.mission.order[ph.mission.turn], { kind: 'pump', count: 3 }, rng, 0);
    }
    expect(phase(s)).toMatchObject({ type: 'missionResult', success: false, shieldGiven: false, potGain: 500 });
    expect(s.history.at(-1)?.summary).toContain(`at ${burstAt} pumps`);
    expect(s.pot).toBe(500); // a small consolation even when it pops
  });

  it('The Balloon: a majority cash-in banks the money; past the target gives a Shield', () => {
    const { s, rng } = toMission('balloon');
    const mission = () => {
      const ph = phase(s);
      if (ph.type !== 'mission' || ph.mission.type !== 'balloon') throw new Error();
      return ph.mission;
    };
    // Pump safely to exactly the target.
    while (mission().pumps < 10) act(s, mission().order[mission().turn], { kind: 'pump', count: 1 }, rng, 0);
    const half = s.order.length / 2;
    for (const id of s.order.slice(0, half)) act(s, id, { kind: 'cash', on: true }, rng, 0);
    expect(mission().cashVotes.length).toBe(half);
    act(s, s.order[0], { kind: 'cash', on: false }, rng, 0);
    act(s, s.order[half], { kind: 'cash', on: true }, rng, 0);
    expect(phase(s).type).toBe('mission');
    act(s, s.order[0], { kind: 'cash', on: true }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'missionResult', success: true, potGain: 1000 });
    expect(s.pot).toBe(1000);
    expect(viewFor(s, s.order[0]).pot).toBe(1000);
  });

  it('Group Quiz: majority answer counts, Traitors see the answer, 3 of 5 passes', () => {
    const { s, rng } = toMission('quiz');
    const traitor = s.order.find((id) => s.players[id].role === 'traitor')!;
    const faithful = s.order.find((id) => s.players[id].role === 'faithful')!;
    for (let q = 0; q < 5; q++) {
      const ph = phase(s);
      if (ph.type !== 'mission' || ph.mission.type !== 'quiz' || s.missionSecret?.type !== 'quiz') throw new Error();
      const right = s.missionSecret.questions[q].answer;
      expect(viewFor(s, traitor).traitor?.quizAnswer).toBe(right);
      expect(JSON.stringify(viewFor(s, faithful).phase)).not.toContain('"answer"');
      // Majority right on the first 3 questions only.
      for (const id of s.order) act(s, id, { kind: 'answer', option: q < 3 ? right : (right + 1) % 4 }, rng, 0);
      const r = phase(s);
      if (r.type !== 'mission' || r.mission.type !== 'quiz') throw new Error();
      expect(r.mission.revealed?.groupCorrect).toBe(q < 3);
      moveOn(s, rng, 'next');
    }
    expect(phase(s)).toMatchObject({ type: 'missionResult', success: true, shieldGiven: true });
  });
});

describe('recruitment', () => {
  /** 9 players, banish one specific player and go to night. */
  function banishThenNight(pickVictim: (s: GameState) => string, seed = 21) {
    const { s, rng } = humanGame(9, seed);
    const victim = pickVictim(s);
    s.phase = { ...s.phase, type: 'discussion' } as Phase;
    for (const id of s.order) act(s, id, { kind: 'ready' }, rng, 0);
    for (const id of s.order) act(s, id, { kind: 'vote', target: id === victim ? s.order.find((x) => x !== victim)! : victim }, rng, 0);
    let ph = phase(s);
    if (ph.type !== 'voteReveal') throw new Error();
    for (const v of ph.votes) {
      act(s, v.voter, { kind: 'reveal' }, rng, 0);
      act(s, v.voter, { kind: 'next' }, rng, 0);
    }
    moveOn(s, rng);
    act(s, victim, { kind: 'reveal' }, rng, 0);
    moveOn(s, rng);
    ph = phase(s);
    expect(ph.type).toBe('night');
    return { s, rng, victim };
  }
  const traitorsOf = (s: GameState) => s.order.filter((id) => s.players[id].alive && s.players[id].role === 'traitor');
  const faithfulOf = (s: GameState) => s.order.filter((id) => s.players[id].alive && s.players[id].role === 'faithful');

  it('after a Traitor is banished, the others can recruit instead of murdering', () => {
    const { s, rng } = banishThenNight((s) => s.order.find((id) => s.players[id].role === 'traitor')!);
    const traitors = traitorsOf(s);
    expect(traitors).toHaveLength(2);
    expect(viewFor(s, traitors[0]).traitor?.canRecruit).toBe(true);
    const target = faithfulOf(s)[0];
    for (const t of traitors) act(s, t, { kind: 'night', target, recruit: true }, rng, 0);
    for (const f of faithfulOf(s)) act(s, f, { kind: 'night', target: traitors[0] }, rng, 0);
    expect(phase(s).type).toBe('night'); // waiting for the answer
    expect(viewFor(s, target).me?.offer).toEqual({ ultimatum: false, fromCastle: false, response: null });
    expect(viewFor(s, faithfulOf(s)[1]).me?.offer).toBeUndefined();
    expect(act(s, faithfulOf(s)[1], { kind: 'offer', accept: true }, rng, 0)).toMatch(/no offer/);
    act(s, target, { kind: 'offer', accept: true }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'breakfast', murdered: null });
    expect(s.players[target].role).toBe('traitor');
    expect(viewFor(s, target).traitor?.team).toContain(target);
  });

  it('a lone Traitor makes an ultimatum: refusing is fatal', () => {
    const { s, rng } = humanGame(9, 21);
    // Make only one Traitor and pretend one was just banished.
    const [keep, ...rest] = traitorsOf(s);
    for (const id of rest) s.players[id].role = 'faithful';
    s.canRecruit = true;
    s.phase = { ...s.phase, type: 'night' } as Phase;
    const target = faithfulOf(s)[0];
    s.players[target].shield = true;
    act(s, keep, { kind: 'night', target, recruit: true }, rng, 0);
    expect(s.offer).toMatchObject({ target, ultimatum: true });
    for (const f of faithfulOf(s)) act(s, f, { kind: 'night', target: keep }, rng, 0);
    act(s, target, { kind: 'offer', accept: false }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'breakfast', murdered: target });
  });

  it("if the last Traitor is banished early, the castle secretly offers someone the role", () => {
    const { s, rng } = humanGame(9, 21);
    const [only, ...rest] = traitorsOf(s);
    for (const id of rest) s.players[id].role = 'faithful';
    s.phase = { ...s.phase, type: 'discussion' } as Phase;
    for (const id of s.order) act(s, id, { kind: 'ready' }, rng, 0);
    for (const id of s.order) act(s, id, { kind: 'vote', target: id === only ? s.order.find((x) => x !== only)! : only }, rng, 0);
    let ph = phase(s);
    if (ph.type !== 'voteReveal') throw new Error();
    for (const v of ph.votes) {
      act(s, v.voter, { kind: 'reveal' }, rng, 0);
      act(s, v.voter, { kind: 'next' }, rng, 0);
    }
    moveOn(s, rng);
    act(s, only, { kind: 'reveal' }, rng, 0);
    moveOn(s, rng);
    ph = phase(s);
    expect(ph.type).toBe('night'); // the game goes on
    expect(s.offer).toMatchObject({ ultimatum: true, fromCastle: true });
    const target = s.offer!.target;
    for (const f of faithfulOf(s)) act(s, f, { kind: 'night', target: faithfulOf(s).find((x) => x !== f)! }, rng, 0);
    act(s, target, { kind: 'offer', accept: true }, rng, 0);
    expect(phase(s)).toMatchObject({ type: 'breakfast', murdered: null });
    expect(traitorsOf(s)).toEqual([target]);
  });
});

describe('double presses', () => {
  it('a turn button pressed twice for the same step only moves on once', () => {
    const { s, rng } = humanGame(6, 3);
    s.phase = { ...s.phase, type: 'discussion' } as Phase;
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'ready' }, rng, 0);
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'vote', target: i === 0 ? 'p1' : 'p0' }, rng, 0);
    const ph = phase(s);
    if (ph.type !== 'voteReveal') throw new Error();
    const first = ph.votes[0].voter;
    s.players[first].connected = false; // away, so anyone may press for them
    const others = s.order.filter((id) => id !== first);
    const key = () => {
      const p = phase(s);
      return p.type === 'voteReveal' ? `${p.id}:${p.cursor}:${p.revealed ? 1 : 0}` : '';
    };
    const revealKey = key();
    expect(act(s, others[0], { kind: 'reveal', step: revealKey }, rng, 0)).toBeNull();
    expect(act(s, others[1], { kind: 'reveal', step: revealKey }, rng, 0)).toBe('Already moved on.');
    const nextKey = key();
    expect(act(s, others[0], { kind: 'next', step: nextKey }, rng, 0)).toBeNull();
    expect(act(s, others[1], { kind: 'next', step: nextKey }, rng, 0)).toBe('Already moved on.');
    const after = phase(s);
    if (after.type !== 'voteReveal') throw new Error();
    expect(after.cursor).toBe(1);
  });
});

describe('presence', () => {
  it('a player who just dropped out still counts as here for a grace period', async () => {
    const { applyPresence, PRESENCE_GRACE_MS } = await import('./engine.ts');
    const { s } = humanGame(6, 1);
    applyPresence(s, { p0: true, p1: 10_000, p2: false }, 10_000 + PRESENCE_GRACE_MS - 1);
    expect([s.players.p0.connected, s.players.p1.connected, s.players.p2.connected, s.players.p3.connected]).toEqual([true, true, false, false]);
    applyPresence(s, { p1: 10_000 }, 10_000 + PRESENCE_GRACE_MS);
    expect(s.players.p1.connected).toBe(false);
  });
});

describe('history', () => {
  it('records every Round Table and mission, shown only once the game is over', () => {
    const { s } = botGame(9, 4);
    expect(s.phase.type).toBe('over');
    const v = viewFor(s, null);
    expect(v.history?.some((h) => h.kind === 'vote' && h.votes!.length > 0)).toBe(true);
    expect(v.history?.some((h) => h.kind === 'mission')).toBe(true);
    const missions = s.history.filter((h) => h.kind === 'mission').length;
    expect(missions).toBeGreaterThanOrEqual(1);
    // Not visible mid-game.
    const { s: early } = humanGame(6, 1);
    expect(viewFor(early, 'p0').history).toBeUndefined();
  });
});

describe('moving on, messages, host mode', () => {
  function toVoteReveal(s: GameState, rng: () => number) {
    s.phase = { ...s.phase, type: 'discussion', deadline: null } as Phase;
    for (const id of s.order) act(s, id, { kind: 'ready' }, rng, 0);
    for (const id of s.order) act(s, id, { kind: 'vote', target: id === 'p1' ? 'p2' : 'p1' }, rng, 0);
    for (let i = 0; i < 20 && phase(s).type === 'voteReveal' && !(phase(s) as { done: boolean }).done; i++) {
      const ph = phase(s);
      if (ph.type !== 'voteReveal') break;
      const speaker = ph.votes[ph.cursor].voter;
      act(s, speaker, { kind: ph.revealed ? 'next' : 'reveal' }, rng, 0);
    }
  }

  it('a majority is needed, and it counts only players who are here', () => {
    const { s, rng } = humanGame(6);
    toVoteReveal(s, rng);
    expect(phase(s)).toMatchObject({ type: 'voteReveal', done: true });
    for (const id of ['p0', 'p2', 'p3']) act(s, id, { kind: 'continue' }, rng, 0);
    expect(phase(s).type).toBe('voteReveal'); // 3 of 6: not more than half
    // Two people leave: now 3 of 4 is a majority.
    s.players.p4.connected = false;
    s.players.p5.connected = false;
    tick(s, rng, 0);
    expect(phase(s).type).toBe('banishReveal');
  });

  it('the Round Table discussion opens the vote when its timer runs out', () => {
    const { s, rng } = humanGame(6);
    s.phase = { type: 'missionResult', id: 50, day: 1, startedAt: 0, deadline: null, mission: 'vault', success: true, shieldGiven: false, summary: '', potGain: 0 };
    moveOn(s, rng);
    const ph = phase(s);
    expect(ph.type).toBe('discussion');
    act(s, 'p0', { kind: 'ready' }, rng, 0);
    tick(s, rng, ph.deadline! - 1);
    expect(phase(s).type).toBe('discussion');
    tick(s, rng, ph.deadline!);
    expect(phase(s).type).toBe('vote');
  });

  it('private messages are only seen by the two people (or yourself for notes)', () => {
    const { s } = humanGame(6);
    expect(whisper(s, 'p0', 'p1', 'I think it is p3', 0)).toBeNull();
    expect(whisper(s, 'p2', 'p2', 'note: p4 was quiet', 0)).toBeNull();
    expect(viewFor(s, 'p1').whispers).toHaveLength(1);
    expect(viewFor(s, 'p0').whispers).toHaveLength(1);
    expect(viewFor(s, 'p2').whispers).toEqual([expect.objectContaining({ text: 'note: p4 was quiet' })]);
    expect(viewFor(s, 'p3').whispers).toEqual([]);
    expect(JSON.stringify(viewFor(s, null))).not.toContain('p3 was');
    s.players.p1.alive = false;
    expect(whisper(s, 'p1', 'p0', 'psst', 0)).toMatch(/out of the game/);
    expect(whisper(s, 'p0', 'p1', 'psst', 0)).toMatch(/out of the game/);
  });

  it('Traitors can message each other during the day', () => {
    const { s } = humanGame(6);
    const traitor = s.order.find((id) => s.players[id].role === 'traitor')!;
    const faithful = s.order.find((id) => s.players[id].role === 'faithful')!;
    expect(traitorChat(s, traitor, 'vote p4', 0)).toBeNull();
    expect(traitorChat(s, faithful, 'hi', 0)).toBe('Not allowed.');
  });

  it('host mode: the host is not a player, sees roles, and moves things on alone', () => {
    const rng = seeded(4);
    const s = createGame('TEST', 0, { quick: true });
    for (let i = 0; i < 7; i++) addPlayer(s, { id: `p${i}`, name: i === 6 ? 'Chris' : `P${i}`, token: '' }, 0);
    expect(setHost(s, 'p0', true, 0)).toBe('Only Chris can be the host.');
    expect(setHost(s, 'p6', true, 0)).toBeNull();
    expect(setHost(s, 'p5', true, 0)).toMatch(/already the host/);
    expect(s.order).toHaveLength(6);
    startGame(s, rng, 0);
    expect(s.players.p6).toBeUndefined();
    const hv = viewFor(s, 'p6');
    expect(hv.me).toBeNull();
    expect(Object.keys(hv.hostView!.roles)).toHaveLength(6);
    expect(viewFor(s, 'p0').hostView).toBeUndefined();

    // The host skips the role reveal without waiting.
    expect(act(s, 'p6', { kind: 'advance' }, rng, 0)).toBeNull();
    expect(phase(s).type).toBe('missionBriefing');
    expect(act(s, 'p6', { kind: 'vote', target: 'p0' }, rng, 0)).toMatch(/doesn’t play/);
    expect(act(s, 'p0', { kind: 'advance' }, rng, 0)).toMatch(/Only the host/);

    // With a host there's no discussion timer, and players can't move on themselves.
    toVoteReveal(s, rng);
    expect(phase(s)).toMatchObject({ type: 'voteReveal', done: true });
    expect(act(s, 'p0', { kind: 'continue' }, rng, 0)).toMatch(/the host/);
    expect(act(s, 'p6', { kind: 'continue' }, rng, 0)).toBeNull();
    expect(phase(s).type).toBe('banishReveal');
    // The host can reveal for the banished player.
    expect(act(s, 'p6', { kind: 'reveal' }, rng, 0)).toBeNull();

    // If the host's phone goes away, players take over with a majority.
    s.host!.connected = false;
    moveOn(s, rng);
    expect(phase(s).type).not.toBe('banishReveal');
  });

  it('house rules: pee/poo names become Probably Henry', () => {
    const s = createGame('TEST', 0);
    addPlayer(s, { id: 'a', name: 'Sir Poops', token: '' }, 0);
    addPlayer(s, { id: 'b', name: 'PEEBLES', token: '' }, 0);
    addPlayer(s, { id: 'c', name: 'Chris', token: '' }, 0);
    expect(s.players.a.name).toBe('Probably Henry');
    expect(s.players.b.name).toBe('Probably Henry 2');
    expect(s.players.c.name).toBe('Chris');
  });
});
