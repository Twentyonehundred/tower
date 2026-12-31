import { describe, expect, it } from 'vitest';
import { addPlayer, createGame, runBots, startGame, tick, viewFor, act } from './engine.ts';
import type { GameState } from './types.ts';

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
  for (let i = 0; i < 20000 && s.phase.type !== 'over'; i++) {
    now += 250;
    runBots(s, rng, now);
    tick(s, rng, now);
    seen.add(s.phase.type);
  }
  return { s, seen };
}

describe('full games with bots', () => {
  for (const n of [6, 7, 8, 9, 12, 15]) {
    it(`finishes with ${n} players`, () => {
      for (let seed = 1; seed <= 30; seed++) {
        const { s } = botGame(n, seed);
        expect(s.phase.type).toBe('over');
        if (s.phase.type !== 'over') return;
        const alive = Object.values(s.players).filter((p) => p.alive);
        const traitorsAlive = alive.filter((p) => p.role === 'traitor');
        expect(s.phase.winner).toBe(traitorsAlive.length ? 'traitors' : 'faithful');
        expect(s.phase.winners.sort()).toEqual(
          (traitorsAlive.length ? traitorsAlive : alive).map((p) => p.id).sort(),
        );
      }
    });
  }

  it('visits every phase type across some games', () => {
    const all = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) botGame(10, seed).seen.forEach((t) => all.add(t));
    for (const t of ['roleReveal', 'mission', 'discussion', 'vote', 'voteReveal', 'banishReveal', 'night', 'breakfast', 'finalVote', 'finalVoteResult', 'finalReveal', 'over'])
      expect(all, t).toContain(t);
  });
});

describe('secrecy', () => {
  it('faithful views never include the traitor list or roles of others', () => {
    const rng = seeded(7);
    const s: GameState = createGame('TEST', 0, { quick: true });
    for (let i = 0; i < 8; i++) addPlayer(s, { id: `p${i}`, name: `P${i}`, token: 't' + i }, 0);
    startGame(s, rng, 0);
    const faithful = Object.values(s.players).find((p) => p.role === 'faithful')!;
    const v = viewFor(s, faithful.id);
    expect(v.traitor).toBeUndefined();
    expect(v.players.every((p) => p.revealedRole === null)).toBe(true);
    expect(JSON.stringify(v)).not.toContain('"token"');
    const traitor = Object.values(s.players).find((p) => p.role === 'traitor')!;
    expect(viewFor(s, traitor.id).traitor?.team.length).toBe(2);
  });
});

describe('rules', () => {
  it('a tie goes to a runoff between the tied players', () => {
    const rng = seeded(3);
    const s = createGame('TEST', 0, { quick: true });
    for (let i = 0; i < 6; i++) addPlayer(s, { id: `p${i}`, name: `P${i}`, token: '' }, 0);
    startGame(s, rng, 0);
    s.phase = { ...s.phase, type: 'discussion' } as GameState['phase'];
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'ready' }, rng, 0);
    expect(s.phase.type).toBe('vote');
    // 3 votes for p0, 3 for p1
    for (let i = 0; i < 6; i++) act(s, `p${i}`, { kind: 'vote', target: i < 3 ? (i === 0 ? 'p1' : 'p0') : i === 3 ? 'p0' : 'p1' }, rng, 0);
    expect(s.phase.type).toBe('voteReveal');
    if (s.phase.type !== 'voteReveal') return;
    expect(s.phase.banished).toBeNull();
    expect(s.phase.tied).toEqual(['p0', 'p1']);
    tick(s, rng, s.phase.deadline!);
    const ph = s.phase as GameState['phase'];
    expect(ph.type).toBe('vote');
    if (ph.type === 'vote') expect(ph.candidates).toEqual(['p0', 'p1']);
  });

  it('a shield blocks the murder', () => {
    const rng = seeded(5);
    const s = createGame('TEST', 0, { quick: true });
    for (let i = 0; i < 6; i++) addPlayer(s, { id: `p${i}`, name: `P${i}`, token: '' }, 0);
    startGame(s, rng, 0);
    const traitors = Object.values(s.players).filter((p) => p.role === 'traitor');
    const victim = Object.values(s.players).find((p) => p.role === 'faithful')!;
    victim.shield = true;
    s.phase = { ...s.phase, type: 'night' } as GameState['phase'];
    for (const p of Object.values(s.players))
      act(s, p.id, { kind: 'night', target: p.role === 'traitor' ? victim.id : traitors[0].id }, rng, 0);
    expect(s.phase.type).toBe('breakfast');
    if (s.phase.type === 'breakfast') expect(s.phase.murdered).toBeNull();
    expect(victim.alive).toBe(true);
    expect(victim.shield).toBe(false);
  });

  it("traitors can't target each other or themselves", () => {
    const rng = seeded(9);
    const s = createGame('TEST', 0);
    for (let i = 0; i < 6; i++) addPlayer(s, { id: `p${i}`, name: `P${i}`, token: '' }, 0);
    startGame(s, rng, 0);
    const [a, b] = Object.values(s.players).filter((p) => p.role === 'traitor');
    s.phase = { ...s.phase, type: 'night' } as GameState['phase'];
    expect(act(s, a.id, { kind: 'night', target: b.id }, rng, 0)).toMatch(/fellow/);
    expect(act(s, a.id, { kind: 'night', target: a.id }, rng, 0)).toMatch(/valid/);
  });
});
