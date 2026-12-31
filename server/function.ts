import { handle, type GameRequest } from './handler.ts';
import { firebaseStore, verifyToken } from './firebase.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed.' }, 405);
  const token = req.headers.get('authorization')?.replace(/^Bearer /, '');
  const uid = token ? await verifyToken(token).catch(() => null) : null;
  if (!uid) return json({ ok: false, error: 'Not signed in.' }, 401);
  const body = (await req.json().catch(() => null)) as GameRequest | null;
  if (!body) return json({ ok: false, error: 'Bad request.' }, 400);
  try {
    return json(await handle(body, uid, firebaseStore()));
  } catch (e) {
    console.error(e);
    const detail = e instanceof Error ? e.message : String(e);
    return json({ ok: false, error: 'Server error. Try again.', detail: detail.slice(0, 200) }, 500);
  }
};
