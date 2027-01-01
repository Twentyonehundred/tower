// Handles one request from a phone: loads the room, applies the action with the
// engine, then writes back the full state plus a separate view for each player.
// Storage is behind the Store interface so this can be tested without Firebase.

import {
  MISSION_TYPES,
  act,
  addPlayer,
  applyPresence,
  createGame,
  removePlayer,
  resetToLobby,
  runBots,
  setHost,
  startGame,
  tick,
  traitorChat,
  updateSettings,
  viewFor,
  whisper,
} from '../shared/engine.ts';
import type { GameState, Input, MissionType, Settings } from '../shared/types.ts';

/** What's stored at rooms/{code}. Everything is JSON strings so Firebase doesn't drop nulls/empty arrays. */
export interface Room {
  state: string;
  public: string;
  views: Record<string, string>;
  updatedAt: number;
  /** written by phones themselves (connected or not) */
  presence?: Record<string, boolean | number>;
}

export interface Store {
  /** Atomically read-modify-write rooms/{code}. `fn` may run more than once. */
  transact(code: string, fn: (room: Room | null) => Room | null): Promise<void>;
  /** Delete some rooms not touched since `before` (housekeeping). */
  cleanup?(before: number): Promise<void>;
}

const ROOM_LIFETIME = 3 * 24 * 60 * 60 * 1000;

export type GameRequest =
  | { action: 'create'; name: string }
  | { action: 'join'; code: string; name: string }
  | { action: 'remove'; code: string; playerId: string }
  | { action: 'addBot'; code: string; count?: number }
  | { action: 'settings'; code: string; patch: Partial<Settings> }
  | { action: 'start'; code: string }
  | { action: 'act'; code: string; input: Input }
  | { action: 'chat'; code: string; text: string }
  | { action: 'whisper'; code: string; to: string; text: string }
  | { action: 'host'; code: string; on: boolean }
  | { action: 'tick'; code: string }
  | { action: 'reset'; code: string };

export type GameResponse = { ok: true; code: string } | { ok: false; error: string };

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
const BOT_NAMES = ['Ada', 'Basil', 'Clara', 'Dev', 'Edie', 'Felix', 'Greta', 'Hugo', 'Ivy', 'Jules', 'Kit', 'Lena', 'Milo', 'Nell', 'Otto', 'Pia'];

function randomCode(rng: () => number) {
  return Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(rng() * CODE_LETTERS.length)]).join('');
}

function randomId(rng: () => number) {
  return Array.from({ length: 16 }, () => Math.floor(rng() * 36).toString(36)).join('');
}

function serialize(s: GameState, now: number): Room {
  const views: Record<string, string> = {};
  for (const id of s.order) if (!s.players[id].bot) views[id] = JSON.stringify(viewFor(s, id));
  if (s.host) views[s.host.id] = JSON.stringify(viewFor(s, s.host.id));
  return { state: JSON.stringify(s), public: JSON.stringify(viewFor(s, null)), views, updatedAt: now };
}

export async function handle(
  req: GameRequest,
  uid: string,
  store: Store,
  now: () => number = Date.now,
  rng: () => number = Math.random,
): Promise<GameResponse> {
  if (!req || typeof req !== 'object' || typeof req.action !== 'string') return { ok: false, error: 'Bad request.' };

  if (req.action === 'create') {
    await store.cleanup?.(now() - ROOM_LIFETIME).catch(() => {});
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = randomCode(rng);
      let error: string | null = null;
      let taken = false;
      await store.transact(code, (room) => {
        if (room) {
          taken = true;
          return room;
        }
        taken = false;
        const t = now();
        const s = createGame(code, t);
        error = addPlayer(s, { id: uid, name: req.name ?? '', token: '' }, t);
        return error ? null : serialize(s, t);
      });
      if (error) return { ok: false, error };
      if (!taken) return { ok: true, code };
    }
    return { ok: false, error: 'Could not create a room, try again.' };
  }

  const code = String((req as { code?: string }).code ?? '').toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return { ok: false, error: 'Room codes are 4 letters.' };

  let error: string | null = null;
  await store.transact(code, (room) => {
    error = null;
    if (!room) {
      error = 'Room not found.';
      return null; // if the room does exist, Firebase retries with real data
    }
    const t = now();
    const s = normalize(JSON.parse(room.state), t);
    applyPresence(s, room.presence ?? {}, t);
    const member = !!s.players[uid] || s.host?.id === uid;
    const needsMember = req.action !== 'join' && req.action !== 'tick';
    if (needsMember && !member) {
      error = 'You are not in this game.';
      return room;
    }

    switch (req.action) {
      case 'join':
        if (member) break; // already in (e.g. refreshed the page)
        error = addPlayer(s, { id: uid, name: req.name ?? '', token: '' }, t);
        break;
      case 'remove':
        error = removePlayer(s, req.playerId);
        break;
      case 'addBot': {
        const count = Math.max(1, Math.min(16, Math.floor(Number(req.count ?? 1)) || 1));
        for (let i = 0; i < count && !error; i++) {
          const used = new Set(s.order.map((id) => s.players[id].name));
          const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${s.order.length + 1}`;
          error = addPlayer(s, { id: 'bot-' + randomId(rng), name, token: '', bot: true }, t);
        }
        break;
      }
      case 'settings':
        error = updateSettings(s, sanitizeSettings(req.patch));
        break;
      case 'start':
        error = startGame(s, rng, t);
        break;
      case 'act':
        error = act(s, uid, req.input, rng, t);
        break;
      case 'chat':
        error = traitorChat(s, uid, String(req.text ?? ''), t);
        break;
      case 'whisper':
        error = whisper(s, uid, String(req.to ?? ''), String(req.text ?? ''), t);
        break;
      case 'host':
        error = setHost(s, uid, !!req.on, t);
        break;
      case 'reset':
        if (s.phase.type !== 'over' && s.phase.type !== 'lobby') error = 'The game is still going.';
        else resetToLobby(s, t);
        break;
      case 'tick':
        break;
      default:
        error = 'Unknown action.';
    }
    runBots(s, rng, t);
    tick(s, rng, t);
    const next = serialize(s, t);
    // Nothing changed (a routine tick, or a rejected action): write back exactly
    // what we read. Firebase still checks it was current, but identical data
    // doesn't invalidate anyone else's in-flight request on the same room.
    if (next.state === room.state && next.public === room.public && sameViews(next.views, room.views)) return room;
    return { ...next, presence: room.presence ?? {} };
  });

  return error ? { ok: false, error } : { ok: true, code };
}

function sanitizeSettings(patch: Partial<Settings> | undefined): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (!patch) return out;
  const n = (v: unknown, lo: number, hi: number) =>
    v === null ? null : typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;
  if ('traitors' in patch && n(patch.traitors, 1, 5) !== undefined) out.traitors = n(patch.traitors, 1, 5)!;
  if ('endgameAt' in patch && n(patch.endgameAt, 2, 6) !== undefined) out.endgameAt = n(patch.endgameAt, 2, 6)!;
  if (typeof patch.quick === 'boolean') out.quick = patch.quick;
  if (typeof patch.hideEndgameRoles === 'boolean') out.hideEndgameRoles = patch.hideEndgameRoles;
  if (Array.isArray(patch.missions)) {
    const valid = MISSION_TYPES.filter((m) => patch.missions!.includes(m));
    if (valid.length) out.missions = valid;
  }
  if (typeof patch.minPlayers === 'number' && [3, 4, 5, 6].includes(patch.minPlayers)) out.minPlayers = patch.minPlayers;
  return out;
}

/** Fill in fields added since a room was saved, so older rooms keep working. */
function normalize(saved: GameState, now: number): GameState {
  const fresh = createGame(saved.code, now);
  const s: GameState = { ...fresh, ...saved, settings: { ...fresh.settings, ...saved.settings } };
  const ph = s.phase as { type: string; mission?: { type?: string } };
  // Missions that no longer exist (Hold the Line became The Balloon).
  s.settings.missions = (s.settings.missions ?? []).filter((m) => MISSION_TYPES.includes(m));
  if (!s.settings.missions.length) s.settings.missions = [...MISSION_TYPES];
  s.missionDeck = (s.missionDeck ?? []).filter((m) => MISSION_TYPES.includes(m));
  // A game saved mid-mission by an older version can't be continued.
  const oldMission = ph.mission?.type != null && !MISSION_TYPES.includes(ph.mission.type as MissionType);
  if ((ph.type === 'mission' && (!ph.mission || oldMission)) || !('lastChange' in saved)) resetToLobby(s, now);
  return s;
}

function sameViews(a: Record<string, string>, b: Record<string, string> | undefined): boolean {
  if (!b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}
