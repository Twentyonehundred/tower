# Turret (working title)

A phone-based Traitors-style social deduction game for 6–15 people in one room.
Design and rules: see [DESIGN.md](DESIGN.md).

## How it fits together
- **Web app** (`client/`): React + Vite, hosted on Netlify. Everyone opens it on their phone.
- **Game function** (`server/function.ts` → `server/handler.ts`, pre-bundled to `netlify/functions/game.mjs` at build time): every action goes
  through this. It's the only thing that can read or change the real game state.
- **Rules engine** (`shared/engine.ts`): pure game logic, unit tested.
- **Firebase Realtime Database**: stores each room. Each phone can read only its own view
  (`rooms/{code}/views/{uid}`), so roles and secret choices stay secret. Players sign in
  anonymously and automatically.
- **No always-on server**: phones nudge the function (`tick`) while bots play, during Hold the Line, and occasionally to notice players who've gone away.

## One-time Firebase setup
1. Create a project at https://console.firebase.google.com (Analytics not needed).
2. **Build → Realtime Database → Create database** (pick a region, start in locked mode).
3. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable.**
4. **Project settings → General → Your apps → Web app (`</>`)**: register an app and copy the
   config values into `VITE_FIREBASE_*` in `.env.local` (copy from `.env.example`).
5. **Project settings → Service accounts → Generate new private key**: copy `project_id`,
   `client_email` and `private_key` into the `FIREBASE_*` values in `.env.local`. Keep this
   file secret; it's gitignored.
6. Deploy the security rules: `firebase use --add` (pick the project), then
   `firebase deploy --only database`.

## Run locally
```
npm install
npm run dev      # http://localhost:5173 (and on your LAN IP for phones)
npm test
```
`npm run dev` also serves the game function at `/api/game`, so the Netlify CLI isn't needed.

## Testing as several people
- **Same browser, several tabs:** add `&seat=2`, `&seat=3`, … to the URL. Each seat is a
  separate player. The lobby's *Settings & testing* section has a link that opens the next seat.
- **Test table:** open `/?grid=6` (up to 12) to create a quick-mode game and see that many players side by side in one window, each one clickable. Add `&missions=vault` (or `envelopes`, `hold`, `quiz`, comma-separated) to test particular missions. The lobby also links to it.
- **Bots:** *+ Add a bot* or *Fill to 8 with bots* in the lobby. Bots make random moves. Combined with
  *Quick timers* and a lower *Minimum players*, you can play a whole game alone in a minute or two.
- Incognito windows and phones also work as separate players.

## Deploy to Netlify
1. Push the repo to GitHub and create a Netlify site from it. Build settings come from
   `netlify.toml`.
2. In **Site configuration → Environment variables**, add every variable from `.env.local`
   (both the `VITE_` ones and the secret `FIREBASE_` ones). For `FIREBASE_PRIVATE_KEY`,
   paste the key with its `\n`s as is.
3. Deploy.

## Speed tip
Every action goes from the phone to Netlify's function, then to the database in
Belgium. If you're in Europe, setting **Site configuration → Functions → Region** to a
European region (e.g. Frankfurt or London), where your Netlify plan allows it, cuts the
delay noticeably.
