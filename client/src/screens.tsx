import { useEffect, useState, type FormEvent } from 'react';
import type { Input } from '../../shared/types.ts';
import { MissionBriefing, MissionPlay, MissionResult } from './missions.tsx';
import { MISSION_NAMES } from '../../shared/names.ts';
import { Card, HoldToView, PlayerPicker, Progress, ReadyButton, RoleWord, Spotlight, alivePlayers, formatTime, isMe, MoveOn, type Ctx } from './ui.tsx';

export const PHASE_TITLES: Record<string, string> = {
  roleReveal: 'Your role',
  missionBriefing: 'Mission',
  mission: 'Mission',
  missionResult: 'Mission',
  discussion: 'Round Table',
  vote: 'Round Table',
  voteReveal: 'Round Table',
  banishReveal: 'Banishment',
  night: 'Night',
  breakfast: 'Breakfast',
  finalVote: 'The final vote',
  finalVoteResult: 'The final vote',
  finalReveal: 'The final reveal',
  over: 'Game over',
};

export function PhaseScreen({ ctx }: { ctx: Ctx }) {
  return (
    <>
      {ctx.view.hostView && <HostPanel ctx={ctx} />}
      <PhaseBody ctx={ctx} />
      <Messages ctx={ctx} />
    </>
  );
}

function PhaseBody({ ctx }: { ctx: Ctx }) {
  switch (ctx.view.phase.type) {
    case 'roleReveal':
      return <RoleReveal ctx={ctx} />;
    case 'missionBriefing':
      return <MissionBriefing ctx={ctx} />;
    case 'mission':
      return <MissionPlay ctx={ctx} />;
    case 'missionResult':
      return <MissionResult ctx={ctx} />;
    case 'discussion':
      return <Discussion ctx={ctx} />;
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

// ---------- host (Claudia) ----------

/** What the host can press right now, if anything. */
function hostAction(view: Ctx['view'], name: Ctx['name']): { label: string; input: Input } | null {
  const ph = view.phase;
  switch (ph.type) {
    case 'roleReveal':
      return { label: 'Everyone’s seen their role: start', input: { kind: 'advance' } };
    case 'missionBriefing':
      return { label: 'Start the mission', input: { kind: 'advance' } };
    case 'discussion':
      return { label: 'Open the vote', input: { kind: 'advance' } };
    case 'breakfast':
      return { label: 'On to today’s mission', input: { kind: 'advance' } };
    case 'missionResult':
      return { label: 'Go to the Round Table', input: { kind: 'continue' } };
    case 'voteReveal':
      if (ph.done) return { label: ph.banished ? 'Banish them' : 'Vote again', input: { kind: 'continue' } };
      return ph.revealed
        ? { label: `Next person`, input: { kind: 'next' } }
        : { label: `Reveal ${name(ph.votes[ph.cursor].voter)}’s vote`, input: { kind: 'reveal' } };
    case 'banishReveal':
      return ph.revealed ? { label: 'Continue', input: { kind: 'continue' } } : { label: `Reveal ${name(ph.playerId)}’s role`, input: { kind: 'reveal' } };
    case 'finalVoteResult':
      return { label: ph.unanimous ? 'The final reveal' : 'Back to the Round Table', input: { kind: 'continue' } };
    case 'finalReveal':
      if (ph.done) return { label: 'Who won?', input: { kind: 'continue' } };
      return ph.revealed
        ? { label: 'Next person', input: { kind: 'next' } }
        : { label: `Reveal ${name(ph.order[ph.cursor].player)}`, input: { kind: 'reveal' } };
    case 'mission':
      if (ph.mission.type === 'quiz' && ph.mission.revealed)
        return { label: ph.mission.index + 1 >= ph.mission.total ? 'See the result' : 'Next question', input: { kind: 'next' } };
      return null;
  }
  return null;
}

function HostPanel({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const hv = view.hostView!;
  const action = hostAction(view, name);
  const waiting = ['roleReveal', 'missionBriefing', 'discussion', 'breakfast', 'vote', 'night', 'finalVote'].includes(view.phase.type);
  const traitors = view.players.filter((p) => hv.roles[p.id] === 'traitor');
  return (
    <Card className="host-panel">
      <div className="row">
        <div className="eyebrow">You’re the host</div>
        {waiting && (
          <span className="muted small">
            {view.submitted.length} of {view.players.filter((p) => p.alive && p.connected).length} done
          </span>
        )}
      </div>
      {action ? (
        <button className="primary" onClick={() => ctx.act(action.input)}>
          {action.label}
        </button>
      ) : (
        <p className="muted small">Waiting for the players…</p>
      )}
      {waiting && action && <p className="muted small">Players can still press ready themselves; this moves on without waiting.</p>}
      <HoldToView label="Hold to see the Traitors">
        <div>
          <span className="traitor">Traitors:</span> {traitors.map((p) => `${p.name}${p.alive ? '' : ' (out)'}`).join(', ') || 'none'}
        </div>
        {hv.objective && view.phase.type.startsWith('mission') && <div className="small">Their objective: {hv.objective}</div>}
      </HoldToView>
    </Card>
  );
}

// ---------- private messages ----------

const MESSAGE_PHASES = ['missionResult', 'discussion', 'vote', 'voteReveal', 'banishReveal', 'finalVote', 'finalVoteResult'];

/**
 * Everyone gets the same Messages box at the Round Table: private messages to any
 * player, notes to yourself, and (for Traitors) the Traitors' chat. So typing
 * never gives anyone away.
 */
function Messages({ ctx }: { ctx: Ctx }) {
  const { view, name, send } = ctx;
  const me = view.me;
  const [to, setTo] = useState<string>('notes');
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<Record<string, number>>({});
  // Mark the open conversation as read.
  const newest = Math.max(0, ...(view.whispers ?? []).map((w) => w.at), ...(view.traitor?.chat ?? []).map((m) => m.at));
  useEffect(() => {
    if (open) setSeen((s) => ({ ...s, [to]: newest }));
  }, [open, to, newest]);
  if (!me?.alive || !MESSAGE_PHASES.includes(view.phase.type)) return null;

  const traitorChat = view.traitor?.chat ?? [];
  const whispers = view.whispers ?? [];
  const threadKey = (w: { from: string; to: string }) => (w.from === w.to ? 'notes' : w.from === me.id ? w.to : w.from);
  const lines =
    to === 'traitors'
      ? traitorChat.filter((m) => m.from).map((m) => ({ from: m.from, text: m.text, at: m.at }))
      : whispers.filter((w) => threadKey(w) === to);
  const unreadIn = (key: string) => {
    const since = seen[key] ?? 0;
    if (key === 'traitors') return traitorChat.filter((m) => m.from && m.from !== me.id && m.at > since).length;
    return whispers.filter((w) => w.from !== me.id && threadKey(w) === key && w.at > since).length;
  };
  const others = view.players.filter((p) => p.alive && p.id !== me.id);
  const keys = [...(view.traitor ? ['traitors'] : []), ...others.map((p) => p.id)];
  const totalUnread = keys.reduce((n, k) => n + unreadIn(k), 0);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (to === 'traitors') send({ action: 'chat', code: view.code, text: t });
    else send({ action: 'whisper', code: view.code, to: to === 'notes' ? me.id : to, text: t });
    setText('');
  };

  return (
    <details className="card messages" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>
        Messages {totalUnread > 0 && <span className="badge">{totalUnread}</span>}
      </summary>
      <div className="chips to-row">
        <button type="button" className={`chip ${to === 'notes' ? 'done' : ''}`} onClick={() => setTo('notes')}>
          My notes
        </button>
        {view.traitor && (
          <button type="button" className={`chip ${to === 'traitors' ? 'done' : ''}`} onClick={() => setTo('traitors')}>
            Traitors {unreadIn('traitors') > 0 && <span className="dot" />}
          </button>
        )}
        {others.map((p) => (
          <button type="button" key={p.id} className={`chip ${to === p.id ? 'done' : ''}`} onClick={() => setTo(p.id)}>
            {p.name} {unreadIn(p.id) > 0 && <span className="dot" />}
          </button>
        ))}
      </div>
      <div className="chat">
        {lines.length === 0 && (
          <div className="muted small">
            {to === 'notes'
              ? 'Only you can see your notes. Jot down who you suspect.'
              : to === 'traitors'
                ? 'Only the Traitors see this.'
                : `Only you and ${name(to)} see these messages.`}
          </div>
        )}
        {lines.slice(-12).map((m, i) => (
          <div key={i}>
            {to !== 'notes' && <strong>{isMe(ctx, m.from) ? 'You' : name(m.from)}: </strong>}
            {m.text}
          </div>
        ))}
      </div>
      <form className="row" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={to === 'notes' ? 'Note' : 'Message'} maxLength={200} />
        <button type="submit" className="small-btn">
          Send
        </button>
      </form>
    </details>
  );
}

// ---------- role ----------

function RoleReveal({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  if (!view.me) return <Card>Players are looking at their roles…</Card>;
  const traitor = view.me.role === 'traitor';
  const fellow = view.traitor?.team.filter((id) => id !== view.me!.id) ?? [];
  return (
    <>
      <Card className="center">
        <p>Make sure nobody can see your screen, then hold the box.</p>
        <HoldToView label="Hold to see your role" className="tall">
          <div className="eyebrow">You are</div>
          <RoleWord role={view.me.role} big />
          {traitor ? (
            <p>
              {fellow.length ? <>Your fellow Traitors: <strong>{fellow.map(name).join(', ')}</strong>.</> : 'You are the only Traitor.'} Murder
              the Faithful one by one, and don’t get caught.
            </p>
          ) : (
            <p>Find the Traitors and banish them before they murder you all.</p>
          )}
        </HoldToView>
        <p className="muted small">You can check your role again any time with the button at the top.</p>
      </Card>
      <Card>
        <ReadyButton ctx={ctx} label="I know my role" />
      </Card>
    </>
  );
}

// ---------- Round Table ----------

function Discussion({ ctx }: { ctx: Ctx }) {
  return (
    <>
      <Card className="center">
        <div className="eyebrow">The Round Table</div>
        <h2 className="title">Who do you suspect?</h2>
        {ctx.view.endgame ? (
          <p>Not everyone wanted to end the game, so there’s another banishment. Who do you still not trust?</p>
        ) : (
          <p>Talk it through: the mission, the votes, anything suspicious.</p>
        )}
        {ctx.view.phase.deadline != null && (
          <div className={`big-timer ${ctx.view.phase.deadline - ctx.now < 20_000 ? 'bad' : ''}`}>
            {formatTime(ctx.view.phase.deadline - ctx.now)}
          </div>
        )}
        {ctx.view.phase.deadline != null && <p className="muted small">Voting opens when everyone’s ready, or when the time runs out.</p>}
      </Card>
      <Card>
        <ReadyButton ctx={ctx} label="I’m ready to vote" />
      </Card>
    </>
  );
}

function VoteScreen({ ctx }: { ctx: Ctx }) {
  const { view } = ctx;
  const ph = view.phase;
  if (ph.type !== 'vote') return null;
  const me = view.me;
  const selected = me?.input?.kind === 'vote' ? me.input.target : undefined;
  return (
    <Card>
      <div className="eyebrow">{ph.runoff ? 'Tie! Vote again' : 'Secret vote'}</div>
      {me?.alive ? (
        <>
          <p>
            {ph.runoff ? 'Choose between the tied players.' : 'Who do you want to banish?'} Votes stay secret until you go round the table.
          </p>
          <PlayerPicker
            ctx={ctx}
            options={ph.candidates.filter((id) => id !== me.id)}
            selected={selected}
            onPick={(target) => ctx.act({ kind: 'vote', target })}
          />
          <p className="muted small">You can change your vote until everyone has voted.</p>
        </>
      ) : (
        <p>Votes are being cast…</p>
      )}
      <Progress ctx={ctx} verb="voted" />
    </Card>
  );
}

function VoteReveal({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'voteReveal') return null;
  const speaker = ph.done ? null : ph.votes[ph.cursor];
  const myTurn = !!speaker && isMe(ctx, speaker.voter);
  const speakerAway = !!speaker && !view.players.find((p) => p.id === speaker.voter)?.connected;
  const canPress = myTurn || (speakerAway && !!view.me);

  // Live tally from what's been revealed.
  const shown = ph.votes.slice(0, ph.done ? ph.votes.length : ph.cursor + (ph.revealed ? 1 : 0));
  const tally: Record<string, number> = {};
  for (const v of shown) tally[v.target] = (tally[v.target] ?? 0) + 1;
  const max = Math.max(0, ...Object.values(tally));

  return (
    <>
      {speaker && (
        <Card className="center">
          <Spotlight ctx={ctx} id={speaker.voter} caption={myTurn ? 'Your turn' : 'Now speaking'} />
          {ph.revealed ? (
            <div className="reveal-target fade-in">
              voted for <strong>{isMe(ctx, speaker.target) ? 'You' : name(speaker.target)}</strong>
            </div>
          ) : (
            <p className="muted">{myTurn ? 'Explain who you voted for and why, then reveal it.' : `${name(speaker.voter)} is explaining their vote…`}</p>
          )}
          {canPress &&
            (ph.revealed ? (
              <button className="primary" onClick={() => ctx.act({ kind: 'next' })}>
                {myTurn ? 'I’m done, next person' : `Done, next person (for ${name(speaker.voter)})`}
              </button>
            ) : (
              <button className="primary" onClick={() => ctx.act({ kind: 'reveal' })}>
                {myTurn ? 'Reveal my vote' : `Reveal for ${name(speaker.voter)} (away)`}
              </button>
            ))}
        </Card>
      )}

      <Card>
        <div className="eyebrow">Round the table</div>
        <ul className="list">
          {ph.votes.map((v, i) => {
            const isRevealed = i < shown.length;
            const current = !ph.done && i === ph.cursor;
            return (
              <li key={v.voter} className={current ? 'current' : ''}>
                <span>{isMe(ctx, v.voter) ? 'You' : name(v.voter)}</span>
                <strong>{isRevealed ? (isMe(ctx, v.target) ? 'You' : name(v.target)) : current ? '…' : ''}</strong>
              </li>
            );
          })}
          {ph.abstained.map((id) => (
            <li key={id} className="muted">
              <span>{name(id)}</span>
              <span>didn’t vote</span>
            </li>
          ))}
        </ul>
        {Object.keys(tally).length > 0 && (
          <div className="tally">
            {Object.entries(tally)
              .sort((a, b) => b[1] - a[1])
              .map(([id, n]) => (
                <span key={id} className={`tally-item ${n === max ? 'lead' : ''}`}>
                  {isMe(ctx, id) ? 'You' : name(id)} <b>{n}</b>
                </span>
              ))}
          </div>
        )}
      </Card>

      {ph.done && (
        <Card className="center">
          <p className="result">
            {ph.banished
              ? ph.randomPick
                ? `Still tied! Chance has chosen ${name(ph.banished)}.`
                : `${isMe(ctx, ph.banished) ? 'You have' : `${name(ph.banished)} has`} been banished.`
              : `It’s a tie between ${ph.tied.map(name).join(' and ')}. Time to vote again.`}
          </p>
          <MoveOn ctx={ctx} label={ph.banished ? 'Continue' : 'Vote again'} />
        </Card>
      )}
    </>
  );
}

function BanishReveal({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'banishReveal') return null;
  const mine = isMe(ctx, ph.playerId);
  const away = !view.players.find((p) => p.id === ph.playerId)?.connected;
  return (
    <Card className="center">
      <Spotlight ctx={ctx} id={ph.playerId} caption="Banished" />
      {!ph.revealed ? (
        <>
          <p className="muted">{mine ? 'Say your final words, then reveal who you really are.' : `${name(ph.playerId)} has the floor for their final words…`}</p>
          {(mine || (away && view.me)) && (
            <button className="primary" onClick={() => ctx.act({ kind: 'reveal' })}>
              {mine ? 'Reveal my role' : `Reveal for ${name(ph.playerId)} (away)`}
            </button>
          )}
        </>
      ) : (
        <>
          <div className="eyebrow">{mine ? 'You were' : 'They were'}</div>
          <div className="fade-in">
            {ph.hidden ? <p className="result">Their role stays secret.</p> : <RoleWord role={ph.role} big />}
          </div>
          <MoveOn ctx={ctx} label="Continue" />
        </>
      )}
    </Card>
  );
}

// ---------- night ----------

function Night({ ctx }: { ctx: Ctx }) {
  const { view, name, send } = ctx;
  const me = view.me;
  const [msg, setMsg] = useState('');
  const [recruitMode, setRecruitMode] = useState(false);
  if (!me?.alive)
    return (
      <Card className="center night-card">
        <div className="moon">☾</div>
        <p>Night has fallen. The Traitors are choosing…</p>
        <Progress ctx={ctx} verb="done" />
      </Card>
    );

  const others = alivePlayers(ctx).filter((p) => p.id !== me.id);
  const myPick = me.input?.kind === 'night' ? me.input : undefined;
  const t = view.traitor;
  const offerCard = me.offer && <OfferCard ctx={ctx} />;

  if (me.role === 'traitor' && t && !(me.offer && me.offer.response)) {
    const targets = others.filter((p) => !t.team.includes(p.id)).map((p) => p.id);
    const teamAlive = t.team.filter((id) => view.players.find((p) => p.id === id)?.alive);
    const picks = teamAlive.map((id) => t.picks[id]);
    const agreed = picks.length > 0 && picks.every((x) => x && x === picks[0]);
    const recruiting = t.canRecruit && recruitMode;
    return (
      <Card className="night-card">
        <div className="moon">☾</div>
        {t.offer ? (
          <p className="center-text">
            {t.offer.response == null
              ? `Your offer has been made to ${name(t.offer.target)}. Waiting for their answer…`
              : t.offer.response
                ? `${name(t.offer.target)} accepted. They are now one of you.`
                : `${name(t.offer.target)} refused.${t.offer.ultimatum ? ' They will not see the morning.' : ''}`}
          </p>
        ) : (
          <>
            {t.canRecruit && (
              <div className="mode-toggle">
                <button className={!recruitMode ? 'on' : ''} onClick={() => setRecruitMode(false)}>
                  Murder
                </button>
                <button className={recruitMode ? 'on' : ''} onClick={() => setRecruitMode(true)}>
                  Recruit
                </button>
              </div>
            )}
            <p>
              {recruiting
                ? teamAlive.length <= 1
                  ? 'Recruit someone instead of murdering. You’re alone, so it’s an ultimatum: join you or be murdered.'
                  : 'Recruit someone instead of murdering. They can say no, and then nobody dies tonight.'
                : 'Choose someone to murder. Every Traitor must choose the same person.'}
            </p>
            <PlayerPicker
              ctx={ctx}
              options={targets}
              selected={myPick && !!myPick.recruit === recruiting ? myPick.target : undefined}
              onPick={(target) => ctx.act({ kind: 'night', target, recruit: recruiting })}
              extra={(id) => {
                const who = teamAlive.filter((tid) => tid !== me.id && t.picks[tid] === id);
                return who.length ? <span className="pick-note">{who.map(name).join(', ')}</span> : null;
              }}
            />
            {teamAlive.length > 1 && <p className="muted small">{agreed ? 'You all agree.' : 'Not agreed yet. Murder and recruit choices must match too.'}</p>}
          </>
        )}
        <TraitorChat ctx={ctx} msg={msg} setMsg={setMsg} send={send} solo={teamAlive.length <= 1} />
        <Progress ctx={ctx} verb="done" />
      </Card>
    );
  }

  // Faithful: a similar-looking screen, so nobody stands out by tapping.
  return (
    <>
      {offerCard}
      <Card className="night-card">
        <div className="moon">☾</div>
        <p>Choose someone. Who do you suspect the most?</p>
        <PlayerPicker ctx={ctx} options={others.map((p) => p.id)} selected={myPick?.target} onPick={(target) => ctx.act({ kind: 'night', target })} />
        <p className="muted small">Your choice is private. Everyone’s suspicions are shown at the end of the game.</p>
        <Progress ctx={ctx} verb="done" />
      </Card>
    </>
  );
}

function OfferCard({ ctx }: { ctx: Ctx }) {
  const offer = ctx.view.me?.offer;
  if (!offer) return null;
  if (offer.response != null)
    return (
      <Card className="offer-card center">
        {offer.response ? (
          <p>
            You are now a <RoleWord role="traitor" />. Your new allies will be revealed when you hold your role.
          </p>
        ) : (
          <p>You refused.{offer.ultimatum ? ' The Traitors will not let you see the morning…' : ''}</p>
        )}
      </Card>
    );
  return (
    <Card className="offer-card center">
      <div className="eyebrow traitor">A secret offer</div>
      <p>
        {offer.fromCastle
          ? 'The castle has chosen you. Become a Traitor, or be murdered tonight.'
          : offer.ultimatum
            ? 'The Traitors want you to join them. Accept, or be murdered tonight.'
            : 'The Traitors want you to join them. If you accept, you play as a Traitor from now on.'}
      </p>
      <p className="muted small">Keep your screen hidden. Nobody else knows about this offer.</p>
      <div className="picker">
        <button className="pick big-pick" onClick={() => ctx.act({ kind: 'offer', accept: true })}>
          Accept
        </button>
        <button className="pick big-pick" onClick={() => ctx.act({ kind: 'offer', accept: false })}>
          Refuse
        </button>
      </div>
    </Card>
  );
}

function TraitorChat({
  ctx,
  msg,
  setMsg,
  send,
  solo,
}: {
  ctx: Ctx;
  msg: string;
  setMsg: (m: string) => void;
  send: Ctx['send'];
  solo: boolean;
}) {
  const t = ctx.view.traitor;
  if (!t) return null;
  const lines = t.chat.slice(-8);
  if (solo && !lines.length) return null;
  return (
    <>
      <div className="chat">
        {lines.length === 0 && <div className="muted small">Messages to your fellow Traitors appear here.</div>}
        {lines.map((m, i) => (
          <div key={i} className={m.from ? '' : 'muted'}>
            {m.from ? (
              <>
                <strong>{isMe(ctx, m.from) ? 'You' : ctx.name(m.from)}:</strong> {m.text}
              </>
            ) : (
              <em>{m.text}</em>
            )}
          </div>
        ))}
      </div>
      {!solo && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (msg.trim()) send({ action: 'chat', code: ctx.view.code, text: msg });
            setMsg('');
          }}
        >
          <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message" maxLength={200} />
          <button type="submit" className="small-btn">
            Send
          </button>
        </form>
      )}
    </>
  );
}

function Breakfast({ ctx }: { ctx: Ctx }) {
  const { view, now, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'breakfast') return null;
  const shown = Math.min(ph.arrivals.length, Math.floor((now - ph.startedAt) / ph.stepMs));
  const revealAt = ph.startedAt + (ph.arrivals.length + 2) * ph.stepMs;
  const revealed = now >= revealAt;
  return (
    <>
      <Card>
        <div className="eyebrow">The players arrive for breakfast…</div>
        <div className="chips">
          {ph.arrivals.slice(0, shown).map((id) => (
            <span key={id} className="chip fade-in">
              {isMe(ctx, id) ? 'You' : name(id)}
            </span>
          ))}
        </div>
        {revealed && (
          <p className="result fade-in">
            {ph.murdered
              ? `${isMe(ctx, ph.murdered) ? 'You' : name(ph.murdered)} never arrived. Murdered by the Traitors.`
              : 'Everyone is here. The Traitors failed to murder anyone last night.'}
          </p>
        )}
      </Card>
      {revealed && (
        <Card>
          <ReadyButton ctx={ctx} label="On to today’s mission" />
        </Card>
      )}
    </>
  );
}

// ---------- endgame ----------

function FinalVote({ ctx }: { ctx: Ctx }) {
  const me = ctx.view.me;
  const choice = me?.input?.kind === 'final' ? me.input.choice : undefined;
  return (
    <Card>
      <div className="eyebrow">Endgame</div>
      <p>
        Do you believe every Traitor is gone? The game only ends if <strong>everyone</strong> votes to end it. If anyone votes to banish,
        there’s another Round Table.
      </p>
      {me?.alive && (
        <div className="picker">
          <button className={`pick big-pick ${choice === 'end' ? 'selected' : ''}`} onClick={() => ctx.act({ kind: 'final', choice: 'end' })}>
            End the game
          </button>
          <button className={`pick big-pick ${choice === 'banish' ? 'selected' : ''}`} onClick={() => ctx.act({ kind: 'final', choice: 'banish' })}>
            Banish again
          </button>
        </div>
      )}
      <Progress ctx={ctx} verb="voted" />
    </Card>
  );
}

function FinalVoteResult({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'finalVoteResult') return null;
  return (
    <Card>
      <ul className="list">
        {ph.choices.map((c) => (
          <li key={c.player}>
            <span>{isMe(ctx, c.player) ? 'You' : name(c.player)}</span>
            <strong>{c.choice === 'end' ? 'End' : 'Banish'}</strong>
          </li>
        ))}
      </ul>
      <p className="result center-text">{ph.unanimous ? 'Unanimous. The game ends!' : 'Not unanimous. Back to the Round Table.'}</p>
      <MoveOn ctx={ctx} label={ph.unanimous ? 'The final reveal' : 'Back to the Round Table'} />
    </Card>
  );
}

function FinalReveal({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const ph = view.phase;
  if (ph.type !== 'finalReveal') return null;
  const current = ph.done ? null : ph.order[ph.cursor];
  const myTurn = !!current && isMe(ctx, current.player);
  const away = !!current && !view.players.find((p) => p.id === current.player)?.connected;
  return (
    <>
      {current && (
        <Card className="center">
          <Spotlight ctx={ctx} id={current.player} caption={myTurn ? 'Your turn' : 'Revealing'} />
          {ph.revealed ? <RoleWord role={current.role} big /> : <p className="muted">{myTurn ? 'Say something, then reveal who you really are.' : '…'}</p>}
          {(myTurn || (away && view.me)) &&
            (ph.revealed ? (
              <button className="primary" onClick={() => ctx.act({ kind: 'next' })}>
                Next
              </button>
            ) : (
              <button className="primary" onClick={() => ctx.act({ kind: 'reveal' })}>
                {myTurn ? 'Reveal my role' : `Reveal for ${name(current.player)} (away)`}
              </button>
            ))}
        </Card>
      )}
      <Card>
        <div className="eyebrow">The survivors</div>
        <ul className="list">
          {ph.order.map((o) => (
            <li key={o.player}>
              <span>{isMe(ctx, o.player) ? 'You' : name(o.player)}</span>
              {o.role ? <RoleWord role={o.role} /> : <span className="muted">?</span>}
            </li>
          ))}
        </ul>
        {ph.done && <MoveOn ctx={ctx} label="Who won?" />}
      </Card>
    </>
  );
}

function Over({ ctx }: { ctx: Ctx }) {
  const { view, name, send } = ctx;
  const ph = view.phase;
  if (ph.type !== 'over') return null;
  const iWon = !!view.me && ph.winners.includes(view.me.id);
  const counts: Record<string, number> = {};
  for (const s of view.suspicions ?? []) counts[s.target] = (counts[s.target] ?? 0) + 1;
  const mostSuspected = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  return (
    <>
      <Card className="center">
        <div className="eyebrow">Game over</div>
        <h2 className={`title ${ph.winner === 'traitors' ? 'traitor' : 'faithful'}`}>
          {ph.winner === 'traitors' ? 'The Traitors win' : 'The Faithful win'}
        </h2>
        <p>Winners: {ph.winners.map((id) => (isMe(ctx, id) ? 'You' : name(id))).join(', ')}</p>
        <div className="pot-final">
          <div className="eyebrow">The pot</div>
          <div className="pot-final-amount">£{view.pot.toLocaleString()}</div>
          {ph.winners.length > 1 && view.pot > 0 && (
            <div className="muted small">£{Math.floor(view.pot / ph.winners.length).toLocaleString()} each</div>
          )}
        </div>
        {view.me && (
          <p className="result">
            {iWon
              ? `You won${view.pot ? ` £${Math.floor(view.pot / ph.winners.length).toLocaleString()}` : ''}! 🎉`
              : 'You didn’t win this time.'}
          </p>
        )}
      </Card>
      <Card>
        <div className="eyebrow">Everyone’s role</div>
        <ul className="list">
          {view.players.map((p) => (
            <li key={p.id} className={p.alive ? '' : 'faded'}>
              <span>
                {p.name}
                {p.out && <span className="muted small"> · {p.out.how} day {p.out.day}</span>}
              </span>
              <RoleWord role={p.revealedRole} />
            </li>
          ))}
        </ul>
        {mostSuspected.length > 0 && (
          <p className="muted small">Most suspected at night: {mostSuspected.map(([id, n]) => `${name(id)} (${n})`).join(', ')}</p>
        )}
        {(view.me || view.hostView) && (
          <button className="primary" onClick={() => send({ action: 'reset', code: view.code })}>
            Play again with the same players
          </button>
        )}
      </Card>
      {!!view.history?.length && <History ctx={ctx} />}
    </>
  );
}

function History({ ctx }: { ctx: Ctx }) {
  const { view, name } = ctx;
  const role = (id: string) => view.players.find((p) => p.id === id)?.revealedRole;
  const who = (id: string) => (
    <span className={`role-word ${role(id) ?? ''}`} style={{ fontFamily: 'inherit' }}>
      {isMe(ctx, id) ? 'You' : name(id)}
    </span>
  );
  return (
    <details className="card history">
      <summary>How the game went</summary>
      {view.history!.map((h, i) =>
        h.kind === 'mission' ? (
          <div key={i} className="history-item">
            <div className="eyebrow">
              Day {h.day} · {MISSION_NAMES[h.mission!]}
            </div>
            <div className={h.success ? 'good' : 'bad'}>{h.success ? 'Succeeded' : 'Failed'}</div>
            <div className="muted small">{h.summary}</div>
            {!!h.potGain && <div className="small good">+£{h.potGain.toLocaleString()} to the pot</div>}
            {h.objective ? (
              <div className="small traitor">
                Secret objective: {h.objective} {h.objectiveAchieved ? '(completed ✔)' : '(not completed)'}
              </div>
            ) : (
              <div className="small muted">No secret objective.</div>
            )}
          </div>
        ) : (
          <div key={i} className="history-item">
            <div className="eyebrow">
              Day {h.day} · Round Table{h.runoff ? ' (re-vote)' : ''}
            </div>
            <ul className="list compact">
              {h.votes!.map((v) => (
                <li key={v.voter}>
                  <span>{who(v.voter)}</span>
                  <span>→ {who(v.target)}</span>
                </li>
              ))}
            </ul>
            {h.banished && <div className="small">Banished: {who(h.banished)}</div>}
          </div>
        ),
      )}
      <p className="muted small">Names are coloured by role: red for Traitors, blue for Faithful.</p>
    </details>
  );
}

// ---------- always shown ----------

export function Players({ ctx }: { ctx: Ctx }) {
  const { view } = ctx;
  const aliveCount = view.players.filter((p) => p.alive).length;
  return (
    <details className="card players-card">
      <summary>
        Players <span className="muted">· {aliveCount} still in</span>
      </summary>
      <ul className="list">
        {view.players.map((p) => (
          <li key={p.id} className={p.alive ? '' : 'faded'}>
            <span>
              {p.name}
              {isMe(ctx, p.id) && <span className="muted"> (you)</span>}
              {!p.bot && !p.connected && p.alive && <span className="away"> away</span>}
            </span>
            <span className="muted small">
              {p.out ? `${p.out.how} · day ${p.out.day}` : ''}
              {p.revealedRole ? ` · ${p.revealedRole}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
