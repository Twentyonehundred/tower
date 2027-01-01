import { useState, type ReactNode } from 'react';
import type { GameRequest } from '../../server/handler.ts';
import type { Input, View } from '../../shared/types.ts';

/** Everything a screen needs. */
export interface Ctx {
  view: View;
  now: number;
  send: (req: GameRequest) => Promise<boolean>;
  act: (input: Input) => Promise<boolean>;
  name: (id: string | null | undefined) => string;
}

export function alivePlayers(ctx: Ctx) {
  return ctx.view.players.filter((p) => p.alive);
}

export function isMe(ctx: Ctx, id: string | null | undefined) {
  return !!id && ctx.view.me?.id === id;
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

/**
 * Content that only shows while held down, so a glance at someone's phone gives
 * nothing away. Everyone gets the same-looking box whatever's inside.
 */
export function HoldToView({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  const [show, setShow] = useState(false);
  const on = () => setShow(true);
  const off = () => setShow(false);
  return (
    <button
      type="button"
      className={`hold-box ${show ? 'open' : ''} ${className}`}
      onPointerDown={on}
      onPointerUp={off}
      onPointerLeave={off}
      onPointerCancel={off}
      onContextMenu={(e) => e.preventDefault()}
    >
      {show ? children : <span className="hold-label">{label}</span>}
    </button>
  );
}

/** "3 of 6 ready" with little dots for who's done. */
export function Progress({ ctx, ids, verb = 'ready' }: { ctx: Ctx; ids?: string[]; verb?: string }) {
  const waitFor = ids ?? alivePlayers(ctx).map((p) => p.id);
  const done = waitFor.filter((id) => ctx.view.submitted.includes(id));
  const missing = waitFor.filter((id) => !ctx.view.submitted.includes(id));
  return (
    <div className="progress">
      <div className="dots">
        {waitFor.map((id) => (
          <span key={id} className={`dot ${ctx.view.submitted.includes(id) ? 'on' : ''}`} />
        ))}
      </div>
      <div className="muted small">
        {done.length} of {waitFor.length} {verb}
        {missing.length > 0 && missing.length <= 3 && <> · waiting for {missing.map(ctx.name).join(', ')}</>}
      </div>
    </div>
  );
}

export function ReadyButton({ ctx, label, waitingLabel = 'Waiting for everyone…' }: { ctx: Ctx; label: string; waitingLabel?: string }) {
  const me = ctx.view.me;
  if (!me?.alive) return <Progress ctx={ctx} />;
  const done = !!me.input;
  return (
    <>
      <button className={done ? 'secondary' : 'primary'} disabled={done} onClick={() => ctx.act({ kind: 'ready' })}>
        {done ? waitingLabel : label}
      </button>
      <Progress ctx={ctx} />
    </>
  );
}

export function PlayerPicker({
  ctx,
  options,
  selected,
  onPick,
  disabled,
  extra,
}: {
  ctx: Ctx;
  options: string[];
  selected: string[] | string | undefined;
  onPick: (id: string) => void;
  disabled?: boolean;
  extra?: (id: string) => ReactNode;
}) {
  const sel = Array.isArray(selected) ? selected : selected ? [selected] : [];
  return (
    <div className="picker">
      {options.map((id) => (
        <button key={id} className={`pick ${sel.includes(id) ? 'selected' : ''}`} disabled={disabled} onClick={() => onPick(id)}>
          <span>{ctx.name(id)}</span>
          {extra?.(id)}
        </button>
      ))}
    </div>
  );
}

/** Big centred name for whoever has the floor. */
export function Spotlight({ ctx, id, caption }: { ctx: Ctx; id: string; caption: ReactNode }) {
  return (
    <div className="spotlight">
      <div className="spotlight-caption">{caption}</div>
      <div className="spotlight-name">{isMe(ctx, id) ? 'You' : ctx.name(id)}</div>
    </div>
  );
}

export function RoleWord({ role, big = false }: { role: 'traitor' | 'faithful' | null | undefined; big?: boolean }) {
  if (!role) return <span className="muted">secret</span>;
  return <span className={`role-word ${role} ${big ? 'big' : ''}`}>{role === 'traitor' ? 'Traitor' : 'Faithful'}</span>;
}

export function formatTime(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The shared "move on" button. It needs more than half of the players to press it,
 * or the host to press it in host mode.
 */
export function MoveOn({ ctx, label, kind = 'continue' }: { ctx: Ctx; label: string; kind?: 'continue' | 'next' }) {
  const { view } = ctx;
  const me = view.me;
  if (view.host?.connected) {
    if (view.hostView) return null; // the host uses their own panel
    return <p className="muted small center-text">Waiting for {view.host.name} (the host) to move on.</p>;
  }
  const pressed = !!me && view.moveOn.ids.includes(me.id);
  const count = view.moveOn.ids.length;
  return (
    <>
      {me?.alive && (
        <button className={pressed ? 'secondary' : 'primary'} disabled={pressed} onClick={() => ctx.act({ kind })}>
          {pressed ? 'Waiting for the others…' : label}
        </button>
      )}
      <p className="muted small center-text">
        {count
          ? `${count} of ${view.moveOn.needed} needed: ${view.moveOn.ids.map((id) => (isMe(ctx, id) ? 'you' : ctx.name(id))).join(', ')}`
          : `Moves on when ${view.moveOn.needed} players have pressed.`}
      </p>
    </>
  );
}
