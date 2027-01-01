import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { call, configured, seat, signIn } from './firebase.ts';
import { useNow, useOnline, usePresence, useRoom, useServerOffset, useTicker, useTurnBuzz, useWakeLock } from './useGame.ts';
import { PHASE_TITLES, PhaseScreen, Players } from './screens.tsx';
import { HoldToView, RoleWord, type Ctx } from './ui.tsx';
import type { GameRequest } from '../../server/handler.ts';
import { MISSION_NAMES, STALE_STEP, stepKey } from '../../shared/names.ts';
import type { Input, MissionType } from '../../shared/types.ts';

const MISSION_LIST: MissionType[] = ['envelopes', 'vault', 'balloon', 'quiz'];

// ---------- URL helpers (room code and test seat live in the URL) ----------

const params = new URLSearchParams(location.search);
/** `?grid=6`: test table showing several players side by side. */
const gridSize = Math.min(12, Math.max(0, Number(params.get('grid') ?? 0)));
/** `?autojoin=Name`: join the room automatically (used by the test table). */
const autojoin = params.get('autojoin');
const embedded = params.has('embed');

function readRoom(): string | null {
  return params.get('room')?.toUpperCase() ?? null;
}
function writeRoom(code: string | null) {
  const p = new URLSearchParams(location.search);
  if (code) p.set('room', code);
  else p.delete('room');
  history.replaceState(null, '', `${location.pathname}${p.size ? '?' + p : ''}`);
}
function joinLink(code: string) {
  return `${location.origin}${location.pathname}?room=${code}`;
}
function seatLink(code: string, n: number) {
  return `${location.origin}${location.pathname}?room=${code}&seat=${n}`;
}
const nameKey = `turret-name${seat}`;
const lastRoomKey = `turret-room${seat}`;

export function App() {
  const [uid, setUid] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(readRoom);
  const [error, setError] = useState<string | null>(null);
  // A choice the player just made, shown straight away while the server catches up.
  const [pending, setPending] = useState<{ phaseId: number; input: Input } | null>(null);
  const offset = useServerOffset();
  const now = useNow(offset);
  const { view, status } = useRoom(code, uid);
  usePresence(code, uid, !!view?.me || !!view?.hostView);
  useTicker(view, offset);
  useTurnBuzz(view);
  useWakeLock((!!view?.me || !!view?.hostView) && view?.phase.type !== 'over');
  const online = useOnline();

  useEffect(() => {
    if (configured) signIn().then((u) => setUid(u.uid), (e) => setError(String(e)));
  }, []);

  // Test table seats join themselves.
  const joinedOnce = useState({ done: false })[0];
  useEffect(() => {
    if (!autojoin || !view || view.me || view.phase.type !== 'lobby' || joinedOnce.done) return;
    joinedOnce.done = true;
    call({ action: 'join', code: view.code, name: autojoin }).then((r) => !r.ok && setError(r.error));
  }, [view, joinedOnce]);

  // Drop the instant choice once the real view has caught up (or moved on).
  useEffect(() => {
    if (!pending || !view) return;
    if (view.phase.id !== pending.phaseId || JSON.stringify(view.me?.input) === JSON.stringify(pending.input)) setPending(null);
  }, [view, pending]);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(t);
  }, [error]);

  if (!configured) return <Setup />;
  if (gridSize) return <TestTable n={gridSize} />;

  const send = async (req: GameRequest) => {
    const res = await call(req);
    // Someone else already pressed it: nothing to tell the user.
    if (!res.ok && res.error !== STALE_STEP) setError(res.error);
    return res.ok;
  };
  const goTo = (c: string | null) => {
    setCode(c);
    writeRoom(c);
    if (c) localStorage.setItem(lastRoomKey, c);
    else localStorage.removeItem(lastRoomKey);
  };

  let body: ReactNode;
  if (!uid) body = <p className="muted center-text">Connecting…</p>;
  else if (!code) body = <Home onError={setError} onEnter={goTo} />;
  else if (status === 'loading' && !view) body = <p className="muted center-text">Opening room {code}…</p>;
  else if (!view)
    body = (
      <section className="card center">
        <p>Room {code} doesn’t exist. Check the code?</p>
        <button className="primary" onClick={() => goTo(null)}>
          Back
        </button>
      </section>
    );
  else {
    const shown =
      pending && view.me && pending.phaseId === view.phase.id ? { ...view, me: { ...view.me, input: pending.input } } : view;
    const name = (id: string | null | undefined) => view.players.find((p) => p.id === id)?.name ?? '?';
    const act = async (input: Input) => {
      // Turn buttons say which step they were pressed for, so double taps only count once.
      const tagged = ['reveal', 'next', 'continue', 'advance'].includes(input.kind) ? { ...input, step: stepKey(view.phase) } : input;
      const instant = ['ready', 'vote', 'night', 'final', 'envelope', 'answer'].includes(input.kind);
      if (instant) setPending({ phaseId: view.phase.id, input });
      const ok = await send({ action: 'act', code: view.code, input: tagged });
      if (instant && !ok) setPending(null);
      return ok;
    };
    const ctx: Ctx = { view: shown, now, send, act, name };
    body = <Game ctx={ctx} onLeave={() => goTo(null)} />;
  }

  return (
    <div className={`app ${embedded ? 'embedded' : ''} ${view && !view.me && !view.hostView && view.phase.type !== 'lobby' ? 'spectator' : ''} phase-${view?.phase.type ?? 'home'}`}>
      {seat && !embedded && <div className="seat-badge">seat {seat}</div>}
      {!online && <div className="offline">Connection lost. Reconnecting…</div>}
      {body}
      {error && (
        <div className="toast" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </div>
  );
}

function Setup() {
  return (
    <div className="app">
      <Brand />
      <section className="card">
        <p>Firebase isn’t configured yet.</p>
        <p className="muted">
          Copy <code>.env.example</code> to <code>.env.local</code> and fill it in. See the README.
        </p>
      </section>
    </div>
  );
}

function Brand({ small = false }: { small?: boolean }) {
  return (
    <div className={`brand ${small ? 'small' : ''}`}>
      <div className="brand-mark">♜</div>
      <div className="brand-name">Turret</div>
      {!small && <div className="brand-tag">Trust no one.</div>}
    </div>
  );
}

// ---------- home: create or join ----------

function Home({ onEnter, onError }: { onEnter: (code: string) => void; onError: (e: string) => void }) {
  const [name, setName] = useState(() => localStorage.getItem(nameKey) ?? '');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);

  const go = async (req: GameRequest) => {
    localStorage.setItem(nameKey, name);
    setBusy(true);
    const res = await call(req);
    setBusy(false);
    if (res.ok) onEnter(res.code);
    else onError(res.error);
  };

  const lastRoom = localStorage.getItem(lastRoomKey);

  return (
    <>
      <Brand />
      {lastRoom && (
        <section className="card">
          <button className="primary" onClick={() => onEnter(lastRoom)}>
            Return to room {lastRoom}
          </button>
        </section>
      )}
      <section className="card">
        <label>
          Your name
          <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} placeholder="Name" autoComplete="nickname" />
        </label>
      </section>
      <section className="card">
        <label>
          Join with a room code
          <input
            value={joinCode}
            maxLength={4}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
            placeholder="ABCD"
            className="code-input"
            autoCapitalize="characters"
          />
        </label>
        <button className="primary" disabled={busy || !name.trim() || joinCode.length !== 4} onClick={() => go({ action: 'join', code: joinCode, name })}>
          Join game
        </button>
      </section>
      <section className="card">
        <button className="secondary" disabled={busy || !name.trim()} onClick={() => go({ action: 'create', name })}>
          Create a new game
        </button>
        <p className="muted small center-text">One person creates the game. Everyone else joins with the code or QR code.</p>
      </section>
      <HowToPlay />
    </>
  );
}

function HowToPlay() {
  return (
    <details className="card how">
      <summary>How to play</summary>
      <p>
        You’re all in a castle. A few of you are secretly <b className="traitor">Traitors</b>; everyone else is <b className="faithful">Faithful</b>.
        Nobody knows how many Traitors there are, except the Traitors themselves.
      </p>
      <h4>Each day</h4>
      <ol>
        <li>
          <b>Mission.</b> Work together on a challenge on your phones. Succeed and someone secretly gets a <b>Shield</b>, which protects them from
          murder that night. Traitors may quietly sabotage it, or chase a secret objective.
        </li>
        <li>
          <b>Round Table.</b> Talk, accuse, defend. Then everyone votes in secret. You go round the table one by one: say who you voted for and why,
          then reveal it on everyone’s phone. The player with the most votes is banished and reveals their role.
        </li>
        <li>
          <b>Night.</b> The Traitors secretly choose someone to murder. Everyone taps their phone at night, so nobody stands out.
        </li>
        <li>
          <b>Breakfast.</b> Find out who didn’t survive the night.
        </li>
      </ol>
      <h4>Recruitment</h4>
      <p>When a Traitor is banished, the others may try to recruit a Faithful instead of murdering. Alone, a Traitor’s offer becomes an ultimatum.</p>
      <h4>The end</h4>
      <p>
        When only a few remain, murders stop. Everyone votes: end the game, or banish again? It only ends if everyone agrees. If any Traitor is still
        there at the end, the Traitors win. If not, the Faithful who are left win.
      </p>
      <h4>Tips</h4>
      <p>Hold-to-view boxes keep secrets off your screen; only hold them when nobody’s looking. If you’re out, stay and watch, but keep quiet.</p>
    </details>
  );
}

// ---------- in a room ----------

function Game({ ctx, onLeave }: { ctx: Ctx; onLeave: () => void }) {
  const { view } = ctx;
  const ph = view.phase;
  if (ph.type === 'lobby') return <Lobby ctx={ctx} onLeave={onLeave} />;
  return (
    <>
      <Header ctx={ctx} />
      {view.me && !view.me.alive && ph.type !== 'over' && (
        <div className="banner">You’re out of the game. Watch, but keep quiet 🤫</div>
      )}
      {!view.me && !view.hostView && <div className="banner">You’re watching this game.</div>}
      <PhaseScreen ctx={ctx} />
      <Players ctx={ctx} />
    </>
  );
}

function Header({ ctx }: { ctx: Ctx }) {
  const { view } = ctx;
  const ph = view.phase;
  return (
    <header className="header">
      <div>
        <div className="eyebrow">
          Day {ph.day}
          {view.endgame ? ' · Endgame' : ''} · {view.code}
        </div>
        <h1 className="phase-title">{PHASE_TITLES[ph.type]}</h1>
      </div>
      {ph.type !== 'lobby' && (
        <div className="pot-chip" title="The prize pot. The winners take it all.">
          <span className="pot-label">Pot</span>£{view.pot.toLocaleString()}
        </div>
      )}
      {view.hostView && <div className="host-chip">Host</div>}
      {view.me && (
        <HoldToView label="Hold: role" className="role-chip">
          <RoleWord role={view.me.role} />
          {view.me.shield && <span> 🛡</span>}
        </HoldToView>
      )}
    </header>
  );
}

// ---------- lobby ----------

function Lobby({ ctx, onLeave }: { ctx: Ctx; onLeave: () => void }) {
  const { view, send } = ctx;
  const code = view.code;
  const [qr, setQr] = useState<string | null>(null);
  const [name, setName] = useState(() => localStorage.getItem(nameKey) ?? '');
  const n = view.players.length;
  const s = view.settings;
  const nextSeat = Number(String(seat).replace(/\D/g, '') || 1) + 1;
  const isHost = !!view.hostView;
  const canManage = !!view.me || isHost;

  useEffect(() => {
    QRCode.toDataURL(joinLink(code), { margin: 1, width: 480, color: { dark: '#1a1420', light: '#f3ead8' } }).then(setQr);
  }, [code]);

  return (
    <>
      <Brand small />
      <section className="card center">
        <div className="eyebrow">Room code</div>
        <div className="room-code">{code}</div>
        {qr && <img src={qr} alt="QR code to join" className="qr" />}
        <div className="muted small">Scan to join, or go to {location.host} and enter the code</div>
      </section>

      {view.host ? (
        <section className="card host-card">
          <div className="row">
            <span>
              <span className="eyebrow">Host</span> {isHost ? 'You' : view.host.name}
            </span>
            {canManage && (
              <button className="small-btn" onClick={() => send({ action: 'host', code, on: false })}>
                {isHost ? 'Play instead' : 'No host'}
              </button>
            )}
          </div>
          <p className="muted small">
            The host doesn’t play. They run the game like the presenter: moving things on, revealing votes, and they can see who the
            Traitors are. No timers with a host.
          </p>
        </section>
      ) : (
        view.me && (
          <section className="card">
            <button className="secondary" onClick={() => send({ action: 'host', code, on: true })}>
              I’ll be the host instead of playing
            </button>
            <p className="muted small">Optional. A host runs the game like the presenter and can see who the Traitors are.</p>
          </section>
        )
      )}

      {!view.me && !isHost && (
        <section className="card">
          <label>
            Your name
            <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
          </label>
          <button
            className="primary"
            disabled={!name.trim()}
            onClick={() => {
              localStorage.setItem(nameKey, name);
              send({ action: 'join', code, name });
            }}
          >
            Join this game
          </button>
        </section>
      )}

      <section className="card">
        <div className="row">
          <h3>Players</h3>
          <span className="muted">
            {n} {n < s.minPlayers ? `· need ${s.minPlayers}+` : ''}
          </span>
        </div>
        <ul className="list">
          {view.players.map((p) => (
            <li key={p.id}>
              <span>
                {p.name}
                {p.bot && <span className="muted"> · bot</span>}
                {p.id === view.me?.id && <span className="muted"> (you)</span>}
                {!p.bot && !p.connected && <span className="away"> away</span>}
              </span>
              {canManage && (
                <button className="small-btn" aria-label={`Remove ${p.name}`} onClick={() => send({ action: 'remove', code, playerId: p.id })}>
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
        {canManage && (
          <button className="primary" disabled={n < s.minPlayers} onClick={() => send({ action: 'start', code })}>
            {n < s.minPlayers ? `Waiting for ${s.minPlayers - n} more` : `Start the game with ${n}`}
          </button>
        )}
      </section>

      {canManage && (
        <details className="card">
          <summary>Settings &amp; testing</summary>
          <label className="row">
            Traitors
            <select
              value={s.traitors ?? ''}
              onChange={(e) => send({ action: 'settings', code, patch: { traitors: e.target.value ? Number(e.target.value) : null } })}
            >
              <option value="">Auto ({n <= 8 ? 2 : 3})</option>
              {[1, 2, 3, 4, 5].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="row">
            Endgame starts at
            <select
              value={s.endgameAt ?? ''}
              onChange={(e) => send({ action: 'settings', code, patch: { endgameAt: e.target.value ? Number(e.target.value) : null } })}
            >
              <option value="">Auto ({n <= 8 ? 3 : 4} left)</option>
              {[2, 3, 4, 5, 6].map((x) => (
                <option key={x} value={x}>
                  {x} left
                </option>
              ))}
            </select>
          </label>
          <label className="row">
            Keep roles secret when banished in the endgame
            <input
              type="checkbox"
              checked={s.hideEndgameRoles}
              onChange={(e) => send({ action: 'settings', code, patch: { hideEndgameRoles: e.target.checked } })}
            />
          </label>
          <div className="eyebrow">Missions</div>
          {MISSION_LIST.map((m) => (
            <label key={m} className="row">
              {MISSION_NAMES[m]}
              <input
                type="checkbox"
                checked={s.missions.includes(m)}
                disabled={s.missions.length === 1 && s.missions.includes(m)}
                onChange={(e) =>
                  send({
                    action: 'settings',
                    code,
                    patch: { missions: e.target.checked ? [...s.missions, m] : s.missions.filter((x) => x !== m) },
                  })
                }
              />
            </label>
          ))}
          <hr />
          <div className="eyebrow">Testing</div>
          <div className="row">
            <button className="secondary" onClick={() => send({ action: 'addBot', code })}>
              + Add a bot
            </button>
            <button className="secondary" disabled={n >= 8} onClick={() => send({ action: 'addBot', code, count: 8 - n })}>
              Fill to 8
            </button>
          </div>
          <label className="row">
            Quick mode (fast bots)
            <input type="checkbox" checked={s.quick} onChange={(e) => send({ action: 'settings', code, patch: { quick: e.target.checked } })} />
          </label>
          <label className="row">
            Minimum players
            <select value={s.minPlayers} onChange={(e) => send({ action: 'settings', code, patch: { minPlayers: Number(e.target.value) } })}>
              {[3, 4, 5, 6].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <a className="button secondary" href={`${location.pathname}?grid=6&room=${code}`} target="_blank" rel="noreferrer">
            Open a test table (several players in one window)
          </a>
          <a className="button secondary" href={seatLink(code, nextSeat)} target="_blank" rel="noreferrer">
            Open another player in a new tab
          </a>
        </details>
      )}

      <button className="ghost" onClick={onLeave}>
        Leave room
      </button>
    </>
  );
}

// ---------- test table: several players in one window ----------

function TestTable({ n }: { n: number }) {
  const [code, setCode] = useState<string | null>(() => params.get('room')?.toUpperCase() ?? null);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const res = await call({ action: 'create', name: 'Player 1' });
    if (!res.ok) return setError(res.error);
    // Test games default to quick mode.
    const missions = params.get('missions')?.split(',') as MissionType[] | undefined;
    await call({ action: 'settings', code: res.code, patch: { quick: true, ...(missions ? { missions } : {}) } });
    setCode(res.code);
    history.replaceState(null, '', `${location.pathname}?grid=${n}&room=${res.code}&own=1`);
  };

  if (!code)
    return (
      <div className="app">
        <Brand small />
        <section className="card">
          <h3>Test table</h3>
          <p>Creates a test game in quick mode and shows {n} players side by side. You play all of them.</p>
          <p className="muted small">Change the number of players with ?grid=… in the address (up to 12).</p>
          <button className="primary" onClick={create}>
            Create test game
          </button>
          <a className="button ghost" href={location.pathname}>
            Back
          </a>
          {error && <p className="traitor">{error}</p>}
        </section>
      </div>
    );

  // Seat 1 uses this browser's normal identity when the table created the game;
  // the others are separate test seats that join themselves.
  const own = new URLSearchParams(location.search).has('own') || !params.get('room');
  const src = (i: number) =>
    i === 1 && own
      ? `${location.pathname}?room=${code}&embed`
      : `${location.pathname}?room=${code}&seat=t${i}&autojoin=Player%20${i}&embed`;

  return (
    <div className="grid-page">
      <div className="grid-bar">
        Test table · room <strong>{code}</strong> · add bots from Player 1’s lobby to reach more players
      </div>
      <div className="grid">
        {Array.from({ length: n }, (_, k) => k + 1).map((i) => (
          <div key={i} className="grid-cell">
            <div className="grid-label">Player {i}</div>
            <iframe src={src(i)} title={`Player ${i}`} />
          </div>
        ))}
      </div>
    </div>
  );
}
