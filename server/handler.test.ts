import { describe, expect, it } from 'vitest';
import { handle, type Room, type Store } from './handler.ts';
import type { Input, View } from '../shared/types.ts';

function memoryStore() {
  const rooms: Record<string, Room> = {};
  const presence: Record<string, Record<string, boolean | number>> = {};
  const store: Store = {
    async transact(code, fn) {
      const current = rooms[code] ? { ...structuredClone(rooms[code]), presence: presence[code] } : null;
      const next = fn(current);
      if (next) rooms[code] = next;
    },
  };
  return { store, rooms, presence };
}

describe('handler', () => {
  it('create, join, bots, start; each player only gets their own view', async () => {
    const { store, rooms, presence } = memoryStore();
    let t = 0;
    const now = () => t;
    const created = await handle({ action: 'create', name: 'Chris' }, 'u1', store, now);
    expect(created.ok).toBe(true);
    const code = (created as { code: string }).code;
    presence[code] = { u1: true, u2: true };
    expect(await handle({ action: 'join', code, name: 'chris' }, 'u2', store, now)).toEqual({ ok: false, error: 'That name is taken.' });
    expect((await handle({ action: 'join', code: code.toLowerCase(), name: 'Sam' }, 'u2', store, now)).ok).toBe(true);
    expect(await handle({ action: 'addBot', code }, 'stranger', store, now)).toEqual({ ok: false, error: 'You are not in this game.' });
    for (let i = 0; i < 4; i++) await handle({ action: 'addBot', code }, 'u1', store, now);
    await handle({ action: 'settings', code, patch: { quick: true } }, 'u1', store, now);
    expect((await handle({ action: 'start', code }, 'u2', store, now)).ok).toBe(true);

    const room = rooms[code];
    expect(Object.keys(room.views).sort()).toEqual(['u1', 'u2']); // no views for bots
    const v1: View = JSON.parse(room.views.u1);
    expect(v1.phase.type).toBe('roleReveal');
    expect(v1.me?.id).toBe('u1');
    expect(room.public).not.toContain('"role":"traitor"');

    // Play to the end: humans take a sensible action on whatever screen they see.
    for (let i = 0; i < 4000; i++) {
      t += 500;
      await handle({ action: 'tick', code }, 'u1', store, now);
      const pub: View = JSON.parse(rooms[code].public);
      if (pub.phase.type === 'over') break;
      for (const uid of ['u1', 'u2']) {
        const v: View = JSON.parse(rooms[code].views[uid]);
        const input = autopilot(v);
        if (input) await handle({ action: 'act', code, input }, uid, store, now);
      }
    }
    const end: View = JSON.parse(rooms[code].public);
    expect(end.phase.type).toBe('over');
    expect((await handle({ action: 'reset', code }, 'u1', store, now)).ok).toBe(true);
    expect(JSON.parse(rooms[code].public).phase.type).toBe('lobby');
  });
});

/** What a cooperative human would press on this screen (null = nothing to do). */
function autopilot(v: View): Input | null {
  const me = v.me;
  if (!me) return null;
  const ph = v.phase;
  const others = v.players.filter((p) => p.alive && p.id !== me.id).map((p) => p.id);
  // Turn-based reveals work even when out of the game.
  if (ph.type === 'voteReveal') {
    if (ph.done) return { kind: 'continue' };
    if (ph.votes[ph.cursor].voter === me.id) return { kind: ph.revealed ? 'next' : 'reveal' };
    return null;
  }
  if (ph.type === 'banishReveal') return ph.playerId === me.id && !ph.revealed ? { kind: 'reveal' } : ph.revealed ? { kind: 'continue' } : null;
  if (ph.type === 'finalReveal') {
    if (ph.done) return { kind: 'continue' };
    return ph.order[ph.cursor].player === me.id ? { kind: ph.revealed ? 'next' : 'reveal' } : null;
  }
  if (ph.type === 'missionResult' || ph.type === 'finalVoteResult') return { kind: 'continue' };
  if (!me.alive) return null;
  if (['roleReveal', 'missionBriefing', 'discussion', 'breakfast'].includes(ph.type)) return me.input ? null : { kind: 'ready' };
  if (ph.type === 'vote') {
    const c = ph.candidates.filter((id) => id !== me.id);
    return me.input || !c.length ? null : { kind: 'vote', target: c[0] };
  }
  if (ph.type === 'night') {
    if (me.offer && me.offer.response == null) return { kind: 'offer', accept: true };
    if (v.traitor) {
      if (v.traitor.offer) return null;
      // Go along with a fellow Traitor's pick, like a real player would.
      const theirs = Object.entries(v.traitor.picks).find(([id]) => id !== me.id)?.[1];
      const mine = me.input?.kind === 'night' ? me.input.target : null;
      if (theirs && theirs !== mine) return { kind: 'night', target: theirs, recruit: false };
      if (mine) return null;
    } else if (me.input) return null;
    const t = others.find((id) => !(v.traitor?.team ?? []).includes(id));
    return t ? { kind: 'night', target: t } : null;
  }
  if (ph.type === 'finalVote') return me.input ? null : { kind: 'final', choice: 'end' };
  if (ph.type === 'mission') {
    const m = ph.mission;
    if (m.type === 'envelopes') {
      if (m.step === 'team' && m.leader === me.id) return { kind: 'team', ids: v.players.filter((p) => p.alive).slice(0, m.teamSize).map((p) => p.id) };
      if (m.step === 'envelopes' && m.team.includes(me.id) && !me.input) return { kind: 'envelope', choice: 'succeed' };
    }
    if (m.type === 'vault' && m.keyholder === me.id) return { kind: 'vaultCode', code: Array(m.length).fill(0) };
    if (m.type === 'balloon') {
      if (m.pumps >= m.target && !m.cashVotes.includes(me.id)) return { kind: 'cash', on: true };
      if (m.pumps < m.target && m.order[m.turn] === me.id) return { kind: 'pump', count: 1 };
    }
    if (m.type === 'quiz') return m.revealed ? { kind: 'next' } : me.input ? null : { kind: 'answer', option: 0 };
  }
  return null;
}
