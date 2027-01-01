import type { MissionType, Phase } from './types.ts';

// Safe for the browser bundle (no secret data like quiz answers).
export const MISSION_NAMES: Record<MissionType, string> = {
  envelopes: 'Sealed Envelopes',
  vault: 'The Vault',
  balloon: 'The Balloon',
  quiz: 'Group Quiz',
};

/**
 * Identifies the exact moment a turn button was pressed for, so a double tap or
 * two people pressing "Next" at once only moves things on once.
 */
export function stepKey(ph: Phase): string {
  const cursor = 'cursor' in ph ? ph.cursor : ph.type === 'mission' && ph.mission.type === 'quiz' ? ph.mission.index : 0;
  const revealed = 'revealed' in ph ? (ph.revealed ? 1 : 0) : ph.type === 'mission' && ph.mission.type === 'quiz' ? (ph.mission.revealed ? 1 : 0) : 0;
  return `${ph.id}:${cursor}:${revealed}`;
}

export const STALE_STEP = 'Already moved on.';

// ---------- house rules (for now; easy to remove) ----------

export const HENRY = 'Probably Henry';
/** Names with "pee" or "poo" anywhere in them become Probably Henry. */
export function houseName(name: string): string {
  return /pee|poo/i.test(name) ? HENRY : name;
}
/** Only someone called Chris can be the host. */
export const canBeHost = (name: string) => name.trim().toLowerCase() === 'chris';

