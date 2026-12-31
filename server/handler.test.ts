import { describe, expect, it } from 'vitest';
import { handle, type Room, type Store } from './handler.ts';
import type { View } from '../shared/types.ts';

function memoryStore() {
  const rooms: Record<string, Room> = {};
  const presence: Record<string, Record<string, boolean>> = {};
  const store: Store = {
    async transact(code, fn) {
      const next = fn(rooms[code] ? structuredClone(rooms[code]) : null);
      if (next) rooms[code] = next;
    },
    async presence(code) {
      return presence[code] ?? {};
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

    // Play to the end: humans always ready / vote for the first option.
    for (let i = 0; i < 3000; i++) {
      t += 500;
      await handle({ action: 'tick', code }, 'u1', store, now);
      const pub: View = JSON.parse(rooms[code].public);
      if (pub.phase.type === 'over') break;
      for (const uid of ['u1', 'u2']) {
        const v: View = JSON.parse(rooms[code].views[uid]);
        if (!v.me?.alive || v.me.input) continue;
        const others = v.players.filter((p) => p.alive && p.id !== uid).map((p) => p.id);
        const ph = v.phase;
        if (ph.type === 'roleReveal' || ph.type === 'mission' || ph.type === 'discussion')
          await handle({ action: 'act', code, input: { kind: 'ready' } }, uid, store, now);
        if (ph.type === 'vote') {
          const c = ph.candidates.filter((id) => id !== uid);
          if (c.length) await handle({ action: 'act', code, input: { kind: 'vote', target: c[0] } }, uid, store, now);
        }
        if (ph.type === 'night') {
          const team = v.traitor?.team ?? [];
          const target = others.find((id) => !team.includes(id));
          if (target) await handle({ action: 'act', code, input: { kind: 'night', target } }, uid, store, now);
        }
        if (ph.type === 'finalVote') await handle({ action: 'act', code, input: { kind: 'final', choice: 'end' } }, uid, store, now);
      }
    }
    const end: View = JSON.parse(rooms[code].public);
    expect(end.phase.type).toBe('over');
    expect((await handle({ action: 'reset', code }, 'u1', store, now)).ok).toBe(true);
    expect(JSON.parse(rooms[code].public).phase.type).toBe('lobby');
  });
});
