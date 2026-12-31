// Firebase Admin connection, used only by the Netlify function.
// Needs these environment variables (Netlify site settings, or .env.local for dev):
//   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_DATABASE_URL

import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import type { Room, Store } from './handler.ts';

function app(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_DATABASE_URL } = process.env;
  if (!FIREBASE_PROJECT_ID || !FIREBASE_CLIENT_EMAIL || !FIREBASE_PRIVATE_KEY || !FIREBASE_DATABASE_URL) {
    throw new Error('Missing FIREBASE_* environment variables.');
  }
  return initializeApp({
    credential: cert({
      projectId: FIREBASE_PROJECT_ID,
      clientEmail: FIREBASE_CLIENT_EMAIL,
      privateKey: FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
    databaseURL: FIREBASE_DATABASE_URL,
  });
}

export async function verifyToken(token: string): Promise<string> {
  const decoded = await getAuth(app()).verifyIdToken(token);
  return decoded.uid;
}

export function firebaseStore(): Store {
  const db = getDatabase(app());
  return {
    async transact(code, fn) {
      // applyLocally: false skips firing local events we don't listen to anyway.
      await db.ref(`rooms/${code}`).transaction((current: Room | null) => fn(current), undefined, false);
    },
    async cleanup(before) {
      const old = await db.ref('rooms').orderByChild('updatedAt').endAt(before).limitToFirst(10).get();
      const updates: Record<string, null> = {};
      old.forEach((room) => {
        updates[room.key!] = null;
      });
      if (Object.keys(updates).length) await db.ref('rooms').update(updates);
    },
  };
}
