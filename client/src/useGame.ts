import { useEffect, useMemo, useRef, useState } from 'react';
import { onDisconnect, onValue, ref, serverTimestamp, set } from 'firebase/database';
import { call, db } from './firebase.ts';
import type { View } from '../../shared/types.ts';

/** Server time offset, so countdowns agree across phones. */
export function useServerOffset(): number {
  const [offset, setOffset] = useState(0);
  useEffect(() => onValue(ref(db, '.info/serverTimeOffset'), (s) => setOffset(s.val() ?? 0)), []);
  return offset;
}

/** Re-render regularly and return the current server time. */
export function useNow(offset: number, everyMs = 250): number {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset), everyMs);
    return () => clearInterval(t);
  }, [offset, everyMs]);
  return Date.now() + offset;
}

export type RoomStatus = 'loading' | 'missing' | 'ready';

/**
 * Subscribe to a room. Returns this player's private view if they're in the game,
 * otherwise the public (spectator) view.
 */
export function useRoom(code: string | null, uid: string | null): { view: View | null; status: RoomStatus } {
  const [mine, setMine] = useState<View | null>(null);
  const [pub, setPub] = useState<View | null>(null);
  const [status, setStatus] = useState<RoomStatus>('loading');

  useEffect(() => {
    setPub(null);
    setStatus('loading');
    // Wait for sign-in: the rules only let signed-in users read rooms, and a
    // refused read would otherwise look like "room doesn't exist".
    if (!code || !uid) return;
    return onValue(
      ref(db, `rooms/${code}/public`),
      (s) => {
        setPub(s.exists() ? JSON.parse(s.val()) : null);
        setStatus(s.exists() ? 'ready' : 'missing');
      },
      () => setStatus('missing'),
    );
  }, [code, uid]);

  useEffect(() => {
    setMine(null);
    if (!code || !uid) return;
    return onValue(ref(db, `rooms/${code}/views/${uid}`), (s) => setMine(s.exists() ? JSON.parse(s.val()) : null));
  }, [code, uid]);

  // Live presence, so "away" is accurate between game actions.
  const [presence, setPresence] = useState<Record<string, boolean | number> | null>(null);
  useEffect(() => {
    setPresence(null);
    if (!code || !uid) return;
    return onValue(ref(db, `rooms/${code}/presence`), (s) => setPresence(s.val() ?? {}), () => setPresence(null));
  }, [code, uid]);

  // Use my view unless the public one is newer (e.g. I was just removed from the lobby).
  const base = mine && (!pub || mine.phase.id >= pub.phase.id) ? mine : pub;
  const view = useMemo(() => {
    if (!base || !presence) return base;
    return { ...base, players: base.players.map((p) => (p.bot ? p : { ...p, connected: presence[p.id] === true })) };
  }, [base, presence]);
  return { view, status };
}

/** Mark this player as connected while the page is open. */
export function usePresence(code: string | null, uid: string | null, joined: boolean) {
  useEffect(() => {
    if (!code || !uid || !joined) return;
    const me = ref(db, `rooms/${code}/presence/${uid}`);
    const off = onValue(ref(db, '.info/connected'), (s) => {
      if (s.val() !== true) return;
      // On disconnect, record when we left (the game gives a short grace period).
      onDisconnect(me).set(serverTimestamp()).then(() => set(me, true));
    });
    return () => {
      off();
      set(me, serverTimestamp()).catch(() => {});
    };
  }, [code, uid, joined]);
}

/**
 * Nothing runs on a server between requests, so phones nudge the game along
 * with `tick` calls when something might have changed without anyone acting:
 *  - Hold the Line is running (its hidden end time needs checking),
 *  - bots are in the game (they move on their own),
 *  - otherwise, now and then, so players who've gone away stop holding things up.
 * One phone (the first connected person) does most of this; everyone else is
 * a slower fallback in case that phone is asleep.
 */
export function useTicker(view: View | null, offset: number) {
  const last = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    const t = setInterval(() => {
      const v = viewRef.current;
      if (!v || v.phase.type === 'lobby' || v.phase.type === 'over') return;
      const leader = v.players.find((p) => !p.bot && p.connected);
      const isLeader = !!v.me && leader?.id === v.me.id;
      const holdRunning = v.phase.type === 'mission' && v.phase.mission.type === 'hold' && v.phase.mission.startedAt != null;
      const bots = v.players.some((p) => p.bot);
      const overdue = v.phase.deadline != null && Date.now() + offset > v.phase.deadline + 200;

      let every = isLeader ? 8000 : 25000;
      if (bots) every = isLeader ? 1200 : 10000;
      if (holdRunning || overdue) every = isLeader ? 700 : 3000;

      if (Date.now() - last.current >= every) {
        last.current = Date.now();
        call({ action: 'tick', code: v.code });
      }
    }, 250);
    return () => clearInterval(t);
  }, [offset]);
}

/** False once the connection to Firebase drops (after having connected). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    let connectedOnce = false;
    return onValue(ref(db, '.info/connected'), (s) => {
      if (s.val() === true) connectedOnce = true;
      setOnline(s.val() === true || !connectedOnce);
    });
  }, []);
  return online;
}

/** Is the game waiting for this player to do something only they can do? */
export function myTurn(view: View | null): string | null {
  const me = view?.me;
  if (!view || !me) return null;
  const ph = view.phase;
  if (ph.type === 'voteReveal' && !ph.done && ph.votes[ph.cursor]?.voter === me.id) return 'vote:' + ph.id + ':' + ph.cursor;
  if (ph.type === 'banishReveal' && !ph.revealed && ph.playerId === me.id) return 'banish:' + ph.id;
  if (ph.type === 'finalReveal' && !ph.done && ph.order[ph.cursor]?.player === me.id) return 'final:' + ph.id + ':' + ph.cursor;
  if (ph.type === 'mission' && ph.mission.type === 'envelopes' && ph.mission.step === 'team' && ph.mission.leader === me.id) return 'leader:' + ph.id;
  if (ph.type === 'mission' && ph.mission.type === 'vault' && ph.mission.keyholder === me.id) return 'key:' + ph.id;
  if (me.offer && me.offer.response == null) return 'offer:' + ph.id;
  return null;
}

/** Buzz the phone when it becomes this player's turn. */
export function useTurnBuzz(view: View | null) {
  const turn = myTurn(view);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (turn && turn !== last.current) navigator.vibrate?.([120, 60, 120]);
    last.current = turn;
  }, [turn]);
}

/** Keep the screen on while in a game, so phones don't lock mid-discussion. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const request = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) l.release();
          else lock = l;
        })
        .catch(() => {});
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', request);
      lock?.release().catch(() => {});
    };
  }, [active]);
}
