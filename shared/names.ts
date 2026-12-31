import type { MissionType } from './types.ts';

// Safe for the browser bundle (no secret data like quiz answers).
export const MISSION_NAMES: Record<MissionType, string> = {
  envelopes: 'Sealed Envelopes',
  vault: 'The Vault',
  hold: 'Hold the Line',
  quiz: 'Group Quiz',
};
