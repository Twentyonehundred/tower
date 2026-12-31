import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, type User } from 'firebase/auth';
import { getDatabase } from 'firebase/database';
import type { GameRequest, GameResponse } from '../../server/handler.ts';

const params = new URLSearchParams(location.search);
/**
 * `?seat=2` gives this tab its own identity, so one browser can play as several
 * people for testing. Each seat is a separately-named Firebase app, which means
 * a separate anonymous sign-in.
 */
export const seat = params.get('seat') ?? '';

export const configured = !!import.meta.env.VITE_FIREBASE_API_KEY;

const app = initializeApp(
  {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  },
  seat ? `seat-${seat}` : undefined,
);
export const auth = getAuth(app);
export const db = getDatabase(app);

export async function signIn(): Promise<User> {
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  return (await signInAnonymously(auth)).user;
}

export async function call(req: GameRequest): Promise<GameResponse> {
  try {
    const user = await signIn();
    const res = await fetch('/api/game', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify(req),
    });
    return (await res.json()) as GameResponse;
  } catch {
    return { ok: false, error: 'Could not reach the game server.' };
  }
}
