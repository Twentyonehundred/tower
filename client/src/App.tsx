import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { call, configured, seat, signIn } from './firebase.ts';
import { useNow, usePresence, useRoom, useServerOffset, useTicker } from './useGame.ts';
import type { GameRequest } from '../../server/handler.ts';
import type { Input, Role, View } from '../../shared/types.ts';

// ---------- URL helpers (room code and test seat live in the URL) ----------

function readRoom(): string | null {
  return new URLSearchParams(location.search).get('room')?.toUpperCase() ?? null;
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

const params = new URLSearchParams(location.search);
/** `?grid=6`: test table showing several players side by side. */
const gridSize = Math.min(12, Math.max(0, Number(params.get('grid') ?? 0)));
/** `?autojoin=Name`: join the room automatically (used by the test table). */
const autojoin = params.get('autojoin');
const embedded = params.has('embed');

// ---------- shared context passed to screens ----------

interface Ctx {
  view: View;
  now: number;
  send: (req: GameRequest) => Promise<boolean>;
  act: (input: Input) => Promise<boolean>;
  name: (id: string | null | undefined) => string;
}

export function App() {
  const [uid, setUid] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(readRoom);
  const [error, setError] = useState<string | null>(null);
  const offset = useServerOffset();
  const now = useNow(offset);
  const { view, status } = useRoom(code, uid);
  usePresence(code, uid, !!view?.me);
  useTicker(view, offset);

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

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(t);
  }, [error]);

  if (!configured) return <Setup />;
  if (gridSize) return <TestTable n={gridSize} />;

  const send = async (req: GameRequest) => {
    const res = await call(req);
    if (!res.ok) setError(res.error);
    return res.ok;
  };
  const goTo = (c: string | null) => {
    setCode(c);
    writeRoom(c);
  };

  let body: ReactNode;
  if (!uid) body = <p className="muted">Connecting…</p>;
  else if (!code) body = <Home onError={setError} onEnter={goTo} />;
  else if (status === 'loading' && !view) body = <p className="muted">Loading room {code}…</p>;
  else if (!view)
    body = (
      <div className="card">
        <p>Room {code} doesn't exist.</p>
        <button onClick={() => goTo(null)}>Back</button>
      </div>
    );
  else {
    const name = (id: string | null | undefined) => view.players.find((p) => p.id === id)?.name ?? '?';
    const ctx: Ctx = {
      view,
      now,
      send,
      act: (input) => send({ action: 'act', code: view.code, input }),
      name,
    };
    body = <Game ctx={ctx} onLeave={() => goTo(null)} />;
  }

  return (
    <div className={`app ${embedded ? 'embedded' : ''}`}>
      {seat && !embedded && <div className="seat-badge">seat {seat}</div>}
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
      <h1>Turret</h1>
      <div className="card">
        <p>Firebase isn't configured yet.</p>
        <p className="muted">
          Copy <code>.env.example</code> to <code>.env.local</code> and fill it in. See the README.
        </p>
      </div>
    </div>
  );
}

// ---------- home: create or join ----------

function Home({ onEnter, onError }: { onEnter: (code: string) => void; onError: (e: string) => void }) {
  const [name, setName] = useState(() => localStorage.getItem(`turret-name${seat}`) ?? '');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);

  const go = async (req: GameRequest) => {
    localStorage.setItem(`turret-name${seat}`, name);
    setBusy(true);
    const res = await call(req);
    setBusy(false);
    if (res.ok) onEnter(res.code);
    else onError(res.error);
  };

  return (
    <>
      <h1>Turret</h1>
      <div className="card">
        <label>
          Your name
          <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} placeholder="Name" />
        </label>
        <button disabled={busy || !name.trim()} onClick={() => go({ action: 'create', name })}>
          Create a new game
        </button>
      </div>
      <div className="card">
        <label>
          Room code
          <input
            value={joinCode}
            maxLength={4}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="ABCD"
            className="code-input"
          />
        </label>
        <button disabled={busy || !name.trim() || joinCode.length !== 4} onClick={() => go({ action: 'join', code: joinCode, name })}>
          Join game
        </button>
      </div>
    </>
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
        <div className="banner">You're out of the game. Watch silently 🤫</div>
      )}
      {!view.me && <div className="banner">You're watching this game.</div>}
      <PhaseScreen ctx={ctx} />
      <Players ctx={ctx} />
    </>
  );
}

const PHASE_TITLES: Record<string, string> = {
  roleReveal: 'Your role',
  mission: 'Mission',
  discussion: 'Round Table',
  vote: 'Round Table: vote',
  voteReveal: 'Round Table: the votes',
  banishReveal: 'Banishment',
  night: 'Night',
  breakfast: 'Breakfast',
  finalVote: 'The final vote',
  finalVoteResult: 'The final vote',
  finalReveal: 'The final reveal',
  over: 'Game over',
};

function Header({ ctx }: { ctx: Ctx }) {
  const { view, now } = ctx;
  const ph = view.phase;
  const left = ph.deadline ? Math.max(0, Math.ceil((ph.deadline - now) / 1000)) : null;
  return (
    <div className="header">
      <div>
        <div className="muted small">
          Room {view.code} · Day {ph.day}
          {view.endgame ? ' · Endgame' : ''}
        </div>
        <h2>{PHASE_TITLES[ph.type]}</h2>
      </div>
      <div className="header-right">
        {left != null && <div className="timer">{formatTime(left)}</div>}
        {view.me && <RoleChip role={view.me.role} shield={view.me.shield} />}
      </div>
    </div>
  );
}

function formatTime(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Hidden until held, so a glance at your phone doesn't give you away. */
function RoleChip({ role, shield }: { role: Role | null; shield: boolean }) {
  const [show, setShow] = useState(false);
  const on = () => setShow(true);
  const off = () => setShow(false);
  return (
    <button
      className={`role-chip ${show ? role ?? '' : ''}`}
      onPointerDown={on}
      onPointerUp={off}
      onPointerLeave={off}
      onPointerCancel={off}
      onContextMenu={(e) => e.preventDefault()}
    >
      {show ? `${role === 'traitor' ? 'Traitor' : 'Faithful'}${shield ? ' 🛡' : ''}` : 'Hold: role'}
    </button>
  );
}

// ---------- lobby ----------

function Lobby({ ctx, onLeave }: { ctx: Ctx; onLeave: () => void }) {
  const { view, send } = ctx;
  const code = view.code;
  const [qr, setQr] = useState<string | null>(null);
  const [name, setName] = useState(() => localStorage.getItem(`turret-name${seat}`) ?? '');
  const n = view.players.length;
  const s = view.settings;
  const nextSeat = Number(seat || 1) + 1;

  useEffect(() => {
    QRCode.toDataURL(joinLink(code), { margin: 1, width: 400 }).then(setQr);
  }, [code]);

  return (
    <>
      <h1>Room {code}</h1>
      {!view.me && (
        <div className="card">
          <label>
            Your name
            <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
          </label>
          <button
            disabled={!name.trim()}
            onClick={() => {
              localStorage.setItem(`turret-name${seat}`, name);
              send({ action: 'join', code, name });
            }}
          >
            Join this game
          </button>
        </div>
      )}

      <div className="card center">
        {qr && <img src={qr} alt="QR code to join" className="qr" />}
        <div className="muted small">{joinLink(code)}</div>
      </div>

      <div className="card">
        <h3>
          Players ({n}/{s.minPlayers}+)
        </h3>
        <ul className="list">
          {view.players.map((p) => (
            <li key={p.id}>
              <span>
                {p.name}
                {p.bot && <span className="muted"> (bot)</span>}
                {p.id === view.me?.id && <span className="muted"> (you)</span>}
                {!p.bot && !p.connected && <span className="muted"> · away</span>}
              </span>
              {view.me && (
                <button className="small-btn" onClick={() => send({ action: 'remove', code, playerId: p.id })}>
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
        {view.me && (
          <div className="row">
            <button className="secondary" onClick={() => send({ action: 'addBot', code })}>
              + Add a bot
            </button>
            <button
              className="secondary"
              disabled={n >= 8}
              onClick={() => send({ action: 'addBot', code, count: 8 - n })}
            >
              Fill to 8 with bots
            </button>
          </div>
        )}
        {view.me && (
          <button disabled={n < s.minPlayers} onClick={() => send({ action: 'start', code })}>
            {n < s.minPlayers ? `Need ${s.minPlayers - n} more` : 'Start the game'}
          </button>
        )}
      </div>

      {view.me && (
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
            Endgame at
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
            Hide roles of players banished in the endgame
            <input
              type="checkbox"
              checked={s.hideEndgameRoles}
              onChange={(e) => send({ action: 'settings', code, patch: { hideEndgameRoles: e.target.checked } })}
            />
          </label>
          <hr />
          <label className="row">
            Quick timers (testing)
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
            Open another player in a new tab (seat {nextSeat})
          </a>
        </details>
      )}

      <button className="secondary" onClick={onLeave}>
        Leave room
      </button>
    </>
  );
}

// ---------- phase screens ----------

function PhaseScreen({ ctx }: { ctx: Ctx }) {
  const ph = ctx.view.phase;
  switch (ph.type) {
    case 'roleReveal':
      return <RoleReveal ctx={ctx} />;
    case 'mission':
      return (
        <div className="card">
          <p>Missions are coming soon. For now, play a challenge in real life if you like.</p>
          <ReadyButton ctx={ctx} label="Continue" />
        </div>
      );
    case 'discussion':
      return (
        <div className="card">
          <p>Discuss. Who do you think the Traitors are?</p>
          <LastFinalVoteNote ctx={ctx} />
          <ReadyButton ctx={ctx} label="Ready to vote" />
        </div>
      );
    case 'vote':
      return <VoteScreen ctx={ctx} />;
    case 'voteReveal':
      return <VoteReveal ctx={ctx} />;
    case 'banishReveal':
      return <BanishReveal ctx={ctx} />;
    case 'night':
      return <Night ctx={ctx} />;
    case 'breakfast':
      return <Breakfast ctx={ctx} />;
    case 'finalVote':
      return <FinalVote ctx={ctx} />;
    case 'finalVoteResult':
      return <FinalVoteResult ctx={ctx} />;
    case 'finalReveal':
      return <FinalReveal ctx={ctx} />;
    case 'over':
      return <Over ctx={ctx} />;
    default:
      return null;
  }
}

function alivePlayers(ctx: Ctx) {
  return ctx.view.players.filter((p) => p.alive);
}

function Progress({ ctx }: { ctx: Ctx }) {
  const waiting = alivePlayers(ctx).length;
  return (
    <div className="muted small">
      {ctx.view.submitted.length}/{waiting} done
    </div>
  );
}

function ReadyButton({ ctx, label }: { ctx: Ctx; label: string }) {
  const me = ctx.view.me;
  if (!me?.alive) return <Progress ctx={ctx} />;
  const done = !!me.input;
  return (
    <>
      <button disabled={done} onClick={() => ctx.act({ kind: 'ready' })}>
        {done ? 'Waiting for others…' : label}
      </button>
      <Progress ctx={ctx} />
    </>
  );
}

function RoleReveal({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const [show, setShow] = useState(false);
  if (!view.me) return <div className="card">Players are looking at their roles…</div>;
  const traitor = view.me.role === 'traitor';
  return (
    <div className="card center">
      <p>Make sure nobody can see your screen.</p>
      <button
        className={`reveal-box ${show ? view.me.role : ''}`}
        onPointerDown={() => setShow(true)}
        onPointerUp={() => setShow(false)}
        onPointerLeave={() => setShow(false)}
        onPointerCancel={() => setShow(false)}
        onContextMenu={(e) => e.preventDefault()}
      >
        {show ? (
          <>
            <div className="big">{traitor ? 'TRAITOR' : 'FAITHFUL'}</div>
            {traitor && view.traitor && (
              <div>Your fellow Traitors: {view.traitor.team.filter((id) => id !== view.me!.id).map(name).join(', ') || 'none'}</div>
            )}
            {!traitor && <div>Find and banish the Traitors.</div>}
          </>
        ) : (
          'Hold to see your role'
        )}
      </button>
      <ReadyButton ctx={ctx} label="Got it" />
    </div>
  );
}

function LastFinalVoteNote({ ctx }: { ctx: Ctx }) {
  if (!ctx.view.endgame) return null;
  return <p className="muted">Not everyone wanted to end the game, so there's another banishment.</p>;
}

function PlayerPicker({
  ctx,
  options,
  selected,
  onPick,
  disabled,
  extra,
}: {
  ctx: Ctx;
  options: string[];
  selected: string | undefined;
  onPick: (id: string) => void;
  disabled?: boolean;
  extra?: (id: string) => ReactNode;
}) {
  return (
    <div className="picker">
      {options.map((id) => (
        <button key={id} className={`pick ${selected === id ? 'selected' : ''}`} disabled={disabled} onClick={() => onPick(id)}>
          {ctx.name(id)}
          {extra?.(id)}
        </button>
      ))}
    </div>
  );
}

function VoteScreen({ ctx }: { ctx: Ctx }) {
  const { view } = ctx;
  const ph = view.phase;
  if (ph.type !== 'vote') return null;
  const me = view.me;
  const selected = me?.input?.kind === 'vote' ? me.input.target : undefined;
  return (
    <div className="card">
      {ph.runoff && <p>It's a tie! Vote again between the tied players.</p>}
      {me?.alive ? (
        <>
          <p>Who do you want to banish? You can change your vote until everyone has voted.</p>
          <PlayerPicker
            ctx={ctx}
            options={ph.candidates.filter((id) => id !== me.id)}
            selected={selected}
            onPick={(target) => ctx.act({ kind: 'vote', target })}
          />
        </>
      ) : (
        <p>Votes are being cast…</p>
      )}
      <Progress ctx={ctx} />
    </div>
  );
}

function VoteReveal({ ctx }: { ctx: Ctx }) {
  const { view, now, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'voteReveal') return null;
  const shown = Math.min(ph.votes.length, Math.floor((now - ph.startedAt) / ph.stepMs) + 1);
  const done = shown >= ph.votes.length && now - ph.startedAt >= ph.votes.length * ph.stepMs;
  const tally: Record<string, number> = {};
  for (const v of ph.votes.slice(0, shown)) if (v.target) tally[v.target] = (tally[v.target] ?? 0) + 1;
  return (
    <div className="card">
      <ul className="list">
        {ph.votes.slice(0, shown).map((v) => (
          <li key={v.voter} className="fade-in">
            <span>{name(v.voter)}</span>
            <strong>{v.target ? name(v.target) : <span className="muted">no vote</span>}</strong>
          </li>
        ))}
      </ul>
      <div className="tally">
        {Object.entries(tally)
          .sort((a, b) => b[1] - a[1])
          .map(([id, n]) => (
            <span key={id}>
              {name(id)}: {n}
            </span>
          ))}
      </div>
      {done && (
        <p className="result fade-in">
          {ph.banished
            ? ph.randomPick
              ? `Still tied. Chance has chosen ${name(ph.banished)}.`
              : `${name(ph.banished)} will be banished.`
            : `It's a tie between ${ph.tied.map(name).join(' and ')}. Time to vote again.`}
        </p>
      )}
    </div>
  );
}

function BanishReveal({ ctx }: { ctx: Ctx }) {
  const { view, now, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'banishReveal') return null;
  const revealed = now - ph.startedAt > 2500;
  return (
    <div className="card center">
      <p>{name(ph.playerId)} has been banished.</p>
      <p>They were…</p>
      {revealed && (
        <div className={`big fade-in ${ph.role ?? ''}`}>
          {ph.role === 'traitor' ? 'A TRAITOR' : ph.role === 'faithful' ? 'A FAITHFUL' : 'Their role stays secret'}
        </div>
      )}
    </div>
  );
}

function Night({ ctx }: { ctx: Ctx }) {
  const { view, name, send } = ctx;
  const me = view.me;
  const [msg, setMsg] = useState('');
  const [notes, setNotes] = useState('');
  if (!me?.alive) return <div className="card">Night has fallen. The Traitors are choosing…</div>;

  const others = alivePlayers(ctx).filter((p) => p.id !== me.id);
  const selected = me.input?.kind === 'night' ? me.input.target : undefined;
  const t = view.traitor;

  if (me.role === 'traitor' && t) {
    const targets = others.filter((p) => !t.team.includes(p.id)).map((p) => p.id);
    const teamAlive = t.team.filter((id) => view.players.find((p) => p.id === id)?.alive);
    const picks = teamAlive.map((id) => t.picks[id]);
    const agreed = picks.length > 0 && picks.every((x) => x && x === picks[0]);
    return (
      <div className="card">
        <p>Choose someone. Every Traitor must pick the same person.</p>
        <PlayerPicker
          ctx={ctx}
          options={targets}
          selected={selected}
          onPick={(target) => ctx.act({ kind: 'night', target })}
          extra={(id) => {
            const who = teamAlive.filter((tid) => tid !== me.id && t.picks[tid] === id);
            return who.length ? <span className="muted small"> ← {who.map(name).join(', ')}</span> : null;
          }}
        />
        <p className="muted small">{agreed ? 'All Traitors agree.' : 'Not agreed yet. If you don\'t agree in time, one of your picks is chosen at random.'}</p>
        <div className="chat">
          {t.chat.slice(-8).map((m, i) => (
            <div key={i}>
              <strong>{name(m.from)}:</strong> {m.text}
            </div>
          ))}
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (msg.trim()) send({ action: 'chat', code: view.code, text: msg });
            setMsg('');
          }}
        >
          <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message" maxLength={200} />
          <button type="submit" className="small-btn">
            Send
          </button>
        </form>
      </div>
    );
  }

  // Faithful: deliberately similar layout so nobody stands out.
  return (
    <div className="card">
      <p>Choose someone. Who do you suspect the most?</p>
      <PlayerPicker ctx={ctx} options={others.map((p) => p.id)} selected={selected} onPick={(target) => ctx.act({ kind: 'night', target })} />
      <p className="muted small">Your choice is private.</p>
      <div className="chat muted small">Private notes, only on this phone:</div>
      <form className="row" onSubmit={(e) => e.preventDefault()}>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes" maxLength={200} />
        <button type="submit" className="small-btn">
          Save
        </button>
      </form>
    </div>
  );
}

function Breakfast({ ctx }: { ctx: Ctx }) {
  const { view, now, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'breakfast') return null;
  const shown = Math.min(ph.arrivals.length, Math.floor((now - ph.startedAt) / ph.stepMs));
  const allIn = shown >= ph.arrivals.length;
  const revealAt = ph.startedAt + (ph.arrivals.length + 2) * ph.stepMs;
  return (
    <div className="card">
      <p>The players arrive for breakfast…</p>
      <ul className="list">
        {ph.arrivals.slice(0, shown).map((id) => (
          <li key={id} className="fade-in">
            {name(id)}
          </li>
        ))}
      </ul>
      {allIn && now >= revealAt && (
        <p className="result fade-in">
          {ph.murdered ? `${name(ph.murdered)} never arrived. They were murdered by the Traitors.` : 'Everyone is here. The Traitors failed to murder anyone last night.'}
        </p>
      )}
    </div>
  );
}

function FinalVote({ ctx }: { ctx: Ctx }) {
  const me = ctx.view.me;
  const choice = me?.input?.kind === 'final' ? me.input.choice : undefined;
  return (
    <div className="card">
      <p>Do you believe every Traitor is gone? The game only ends if <strong>everyone</strong> votes to end it.</p>
      {me?.alive && (
        <div className="picker">
          <button className={`pick ${choice === 'end' ? 'selected' : ''}`} onClick={() => ctx.act({ kind: 'final', choice: 'end' })}>
            End the game
          </button>
          <button className={`pick ${choice === 'banish' ? 'selected' : ''}`} onClick={() => ctx.act({ kind: 'final', choice: 'banish' })}>
            Banish again
          </button>
        </div>
      )}
      <Progress ctx={ctx} />
    </div>
  );
}

function FinalVoteResult({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'finalVoteResult') return null;
  return (
    <div className="card">
      <ul className="list">
        {ph.choices.map((c) => (
          <li key={c.player}>
            <span>{name(c.player)}</span>
            <strong>{c.choice === 'end' ? 'End' : 'Banish'}</strong>
          </li>
        ))}
      </ul>
      <p className="result">{ph.unanimous ? 'Unanimous. The game ends!' : 'Not unanimous. Back to the Round Table.'}</p>
    </div>
  );
}

function FinalReveal({ ctx }: { ctx: Ctx }) {
  const { view, now, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'finalReveal') return null;
  const shown = Math.min(ph.order.length, Math.floor((now - ph.startedAt) / ph.stepMs) + 1);
  return (
    <div className="card">
      <p>Each survivor reveals who they really are…</p>
      <ul className="list">
        {ph.order.slice(0, shown).map((o) => (
          <li key={o.player} className="fade-in">
            <span>{name(o.player)}</span>
            <strong className={o.role}>{o.role === 'traitor' ? 'TRAITOR' : 'Faithful'}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Over({ ctx }: { ctx: Ctx }) {
  const { view, name, send } = ctx;
  const ph = view.phase;
  if (ph.type !== 'over') return null;
  const iWon = !!view.me && ph.winners.includes(view.me.id);
  const counts: Record<string, Record<string, number>> = {};
  for (const s of view.suspicions ?? []) {
    counts[s.target] ??= {};
    counts[s.target][s.voter] = (counts[s.target][s.voter] ?? 0) + 1;
  }
  const mostSuspected = Object.entries(counts)
    .map(([id, by]) => [id, Object.values(by).reduce((a, b) => a + b, 0)] as const)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  return (
    <div className="card center">
      <div className={`big ${ph.winner === 'traitors' ? 'traitor' : 'faithful'}`}>
        {ph.winner === 'traitors' ? 'The Traitors win' : 'The Faithful win'}
      </div>
      <p>Winners: {ph.winners.map(name).join(', ')}</p>
      {view.me && <p className="result">{iWon ? 'You won! 🎉' : 'You did not win this time.'}</p>}
      {mostSuspected.length > 0 && (
        <p className="muted small">Most suspected at night: {mostSuspected.map(([id, n]) => `${name(id)} (${n})`).join(', ')}</p>
      )}
      {view.me && (
        <button onClick={() => send({ action: 'reset', code: view.code })}>Play again with the same players</button>
      )}
    </div>
  );
}

// ---------- everyone ----------

function Players({ ctx }: { ctx: Ctx }) {
  const { view } = ctx;
  return (
    <div className="card">
      <h3>Players</h3>
      <ul className="list">
        {view.players.map((p) => (
          <li key={p.id} className={p.alive ? '' : 'out'}>
            <span>
              {p.name}
              {p.id === view.me?.id && <span className="muted"> (you)</span>}
              {!p.bot && !p.connected && p.alive && <span className="muted"> · away</span>}
            </span>
            <span className="muted small">
              {p.out ? `${p.out.how} day ${p.out.day}` : ''}
              {p.revealedRole ? ` · ${p.revealedRole}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- test table: several players in one window ----------

function TestTable({ n }: { n: number }) {
  const [code, setCode] = useState<string | null>(() => params.get('room')?.toUpperCase() ?? null);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const res = await call({ action: 'create', name: 'Player 1' });
    if (!res.ok) return setError(res.error);
    // Test games default to quick timers.
    await call({ action: 'settings', code: res.code, patch: { quick: true } });
    setCode(res.code);
    history.replaceState(null, '', `${location.pathname}?grid=${n}&room=${res.code}`);
  };

  if (!code)
    return (
      <div className="app">
        <h1>Test table</h1>
        <div className="card">
          <p>Creates a test game with quick timers and shows {n} players side by side. You play all of them.</p>
          <p className="muted small">Change the number of players with ?grid=… in the address (up to 12).</p>
          <button onClick={create}>Create test game</button>
          <a className="button secondary" href={location.pathname}>
            Back
          </a>
          {error && <p className="traitor">{error}</p>}
        </div>
      </div>
    );

  // Seat 1 uses this browser's normal identity (it created the game when
  // created here); the others are separate test seats that join themselves.
  const src = (i: number) =>
    i === 1 && !params.get('room')
      ? `${location.pathname}?room=${code}&embed`
      : `${location.pathname}?room=${code}&seat=t${i}&autojoin=Player%20${i}&embed`;

  return (
    <div className="grid-page">
      <div className="grid-bar">
        Test table · room <strong>{code}</strong> · add bots from any seat to reach more players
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
