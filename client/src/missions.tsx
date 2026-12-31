import { useEffect, useRef, useState } from 'react';
import { MISSION_NAMES } from '../../shared/names.ts';
import type { MissionPublic, MissionType } from '../../shared/types.ts';
import { Card, HoldToView, PlayerPicker, Progress, ReadyButton, Spotlight, alivePlayers, formatTime, isMe, type Ctx } from './ui.tsx';

const RULES: Record<MissionType, string[]> = {
  envelopes: [
    'A Leader is chosen at random. They pick a team.',
    'Each team member secretly seals an envelope: Succeed or Sabotage. Only Traitors can sabotage.',
    'If even one envelope is sabotaged, the mission fails. You only learn how many, never who.',
  ],
  vault: [
    'Everyone is given part of the Vault code. Some digits are shared between players.',
    'Say your digit out loud. A Keyholder enters the code, with 3 attempts.',
    'Each attempt shows which digits were right. Traitors may have lied about theirs…',
  ],
  hold: [
    'Everyone presses and holds the button on their phone.',
    'The clock starts when everyone is holding. Keep holding until the hidden time runs out.',
    'If anyone lets go early, the mission fails. You won’t be told who.',
  ],
  quiz: [
    '5 questions. Everyone answers privately, and the most popular answer counts for the group.',
    'Get at least 3 right to succeed. Everyone’s answers are shown after each question.',
    'Traitors know the right answers…',
  ],
};

export function MissionBriefing({ ctx }: { ctx: Ctx }) {
  const ph = ctx.view.phase;
  if (ph.type !== 'missionBriefing') return null;
  const t = ctx.view.traitor;
  return (
    <>
      <Card className="center">
        <div className="eyebrow">Today’s mission</div>
        <h2 className="title">{MISSION_NAMES[ph.mission]}</h2>
        <ul className="rules">
          {RULES[ph.mission].map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="reward">Succeed and a Shield will be secretly given to one player. It protects them from murder tonight.</p>
        <p className="muted small">The Traitors may have a secret objective. If they complete it, no Shield is given.</p>
      </Card>
      {ctx.view.me && (
        <Card>
          <HoldToView label="Hold to read your secret briefing">
            {t ? (
              t.objective ? (
                <>
                  <div className="eyebrow traitor">Traitor objective</div>
                  <div>{t.objective.text}</div>
                </>
              ) : (
                <>
                  <div className="eyebrow traitor">No objective this time</div>
                  <div>Sabotage if you dare, or play along to look innocent.</div>
                </>
              )
            ) : (
              <>
                <div className="eyebrow faithful">You are Faithful</div>
                <div>Do your best, and watch for anyone who seems to be sabotaging.</div>
              </>
            )}
          </HoldToView>
        </Card>
      )}
      <Card>
        <ReadyButton ctx={ctx} label="Ready to start" />
      </Card>
    </>
  );
}

export function MissionPlay({ ctx }: { ctx: Ctx }) {
  const ph = ctx.view.phase;
  if (ph.type !== 'mission') return null;
  const m = ph.mission;
  switch (m.type) {
    case 'envelopes':
      return <Envelopes ctx={ctx} m={m} />;
    case 'vault':
      return <Vault ctx={ctx} m={m} />;
    case 'hold':
      return <Hold ctx={ctx} m={m} />;
    case 'quiz':
      return <Quiz ctx={ctx} m={m} />;
  }
}

// ---------- Sealed Envelopes ----------

function Envelopes({ ctx, m }: { ctx: Ctx; m: Extract<MissionPublic, { type: 'envelopes' }> }) {
  const me = ctx.view.me;
  const [team, setTeam] = useState<string[]>([]);
  const [note, setNote] = useState(false);
  const leaderAway = !ctx.view.players.find((p) => p.id === m.leader)?.connected;
  const iLead = isMe(ctx, m.leader) || (leaderAway && !!me);

  if (m.step === 'team') {
    return (
      <Card>
        <Spotlight ctx={ctx} id={m.leader} caption="The Leader" />
        {iLead ? (
          <>
            <p>
              {isMe(ctx, m.leader) ? 'You are' : `${ctx.name(m.leader)} is away, so you can choose for them. They are`} the Leader. Choose{' '}
              <strong>{m.teamSize}</strong> players for the mission. You can include yourself. Talk it over with the group first if you like.
            </p>
            <PlayerPicker
              ctx={ctx}
              options={alivePlayers(ctx).map((p) => p.id)}
              selected={team}
              onPick={(id) => setTeam((t) => (t.includes(id) ? t.filter((x) => x !== id) : t.length < m.teamSize ? [...t, id] : t))}
            />
            <button className="primary" disabled={team.length !== m.teamSize} onClick={() => ctx.act({ kind: 'team', ids: team })}>
              {team.length === m.teamSize ? 'Send this team' : `Choose ${m.teamSize - team.length} more`}
            </button>
          </>
        ) : (
          <p className="center-text">
            {ctx.name(m.leader)} is choosing a team of {m.teamSize}. Lobby them!
          </p>
        )}
      </Card>
    );
  }

  const onTeam = !!me && m.team.includes(me.id);
  const choice = me?.input?.kind === 'envelope' ? me.input.choice : null;
  return (
    <Card>
      <div className="eyebrow">The team</div>
      <div className="chips">
        {m.team.map((id) => (
          <span key={id} className={`chip ${ctx.view.submitted.includes(id) ? 'done' : ''}`}>
            {isMe(ctx, id) ? 'You' : ctx.name(id)} {ctx.view.submitted.includes(id) ? '✉' : '…'}
          </span>
        ))}
      </div>
      {onTeam && me?.alive ? (
        choice ? (
          <p className="center-text">Your envelope is sealed. Waiting for the rest of the team…</p>
        ) : (
          <>
            <p>Seal your envelope in secret. Keep your screen hidden.</p>
            {note && <p className="small faithful">You’re Faithful, so you can only seal Succeed.</p>}
            <div className="picker">
              <button className="pick big-pick" onClick={() => ctx.act({ kind: 'envelope', choice: 'succeed' })}>
                ✉ Succeed
              </button>
              {/* Faithful players see exactly the same buttons; theirs just explains privately. */}
              <button
                className="pick big-pick"
                onClick={() => (me.role === 'traitor' ? ctx.act({ kind: 'envelope', choice: 'sabotage' }) : setNote(true))}
              >
                ✉ Sabotage
              </button>
            </div>
          </>
        )
      ) : (
        <p className="center-text">The team is sealing their envelopes…</p>
      )}
      <Progress ctx={ctx} ids={m.team} verb="sealed" />
    </Card>
  );
}

// ---------- The Vault ----------

function Vault({ ctx, m }: { ctx: Ctx; m: Extract<MissionPublic, { type: 'vault' }> }) {
  const me = ctx.view.me;
  const [digits, setDigits] = useState<number[]>([]);
  const keyholderAway = !ctx.view.players.find((p) => p.id === m.keyholder)?.connected;
  const iHoldKey = isMe(ctx, m.keyholder) || (keyholderAway && !!me);
  const attemptsLeft = m.maxAttempts - m.attempts.length;
  useEffect(() => setDigits([]), [m.attempts.length]);

  return (
    <>
      {!!me?.vaultDigits?.length && (
        <Card>
          <HoldToView label="Hold to see your part of the code">
            <div className="vault-mine">
              {me.vaultDigits.map((d) => (
                <div key={d.position} className="vault-digit-row">
                  <span className="muted">Digit {d.position + 1} is</span> <span className="vault-digit">{d.digit}</span>
                  {d.fake != null && (
                    <div className="small traitor">
                      Traitor tip: you could claim it’s <strong>{d.fake}</strong>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </HoldToView>
          <p className="muted small">Tell the group your digit, or lie if you’re a Traitor. Others may hold the same digit.</p>
        </Card>
      )}
      <Card>
        <Spotlight ctx={ctx} id={m.keyholder} caption="Keyholder" />
        <div className="vault-slots">
          {Array.from({ length: m.length }, (_, i) => (
            <span key={i} className="slot">
              {i + 1}
            </span>
          ))}
        </div>
        {m.attempts.map((a, i) => (
          <div key={i} className="vault-attempt">
            <span className="muted small">Try {i + 1}</span>
            {a.code.map((d, j) => (
              <span key={j} className={`slot ${a.correct[j] ? 'right' : 'wrong'}`}>
                {d}
              </span>
            ))}
          </div>
        ))}
        <p className="muted small center-text">
          {attemptsLeft} attempt{attemptsLeft === 1 ? '' : 's'} left
        </p>
        {iHoldKey && me?.alive !== false && (
          <>
            <div className="vault-entry">
              {Array.from({ length: m.length }, (_, i) => (
                <span key={i} className={`slot ${digits[i] != null ? 'filled' : ''}`}>
                  {digits[i] ?? ''}
                </span>
              ))}
            </div>
            <div className="keypad">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                <button key={d} onClick={() => digits.length < m.length && setDigits([...digits, d])}>
                  {d}
                </button>
              ))}
              <button className="secondary" onClick={() => setDigits(digits.slice(0, -1))}>
                ⌫
              </button>
              <button onClick={() => digits.length < m.length && setDigits([...digits, 0])}>0</button>
              <button
                className="primary"
                disabled={digits.length !== m.length}
                onClick={() => ctx.act({ kind: 'vaultCode', code: digits })}
              >
                Try
              </button>
            </div>
          </>
        )}
        {!iHoldKey && <p className="center-text">Tell {ctx.name(m.keyholder)} your digit.</p>}
      </Card>
    </>
  );
}

// ---------- Hold the Line ----------

function Hold({ ctx, m }: { ctx: Ctx; m: Extract<MissionPublic, { type: 'hold' }> }) {
  const me = ctx.view.me;
  const [local, setLocal] = useState<boolean | null>(null);
  const holdingRef = useRef(false);
  const holding = local ?? !!me?.holding;

  const set = (down: boolean) => {
    if (holdingRef.current === down) return;
    holdingRef.current = down;
    setLocal(down);
    ctx.act({ kind: 'hold', down }).finally(() => setLocal(null));
  };

  // Letting go of the phone (switching app, locking) counts as letting go.
  useEffect(() => {
    const release = () => document.hidden && set(false);
    document.addEventListener('visibilitychange', release);
    return () => document.removeEventListener('visibilitychange', release);
  });

  const started = m.startedAt != null;
  return (
    <Card className="center">
      <div className="eyebrow">{started ? 'Don’t let go!' : `${m.holdingCount} of ${m.needed} holding`}</div>
      {started && <div className="big-timer">{formatTime(ctx.now - m.startedAt!)}</div>}
      {me?.alive ? (
        <button
          className={`hold-button ${holding ? 'down' : ''}`}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
            set(true);
          }}
          onPointerUp={() => set(false)}
          onPointerCancel={() => set(false)}
          onContextMenu={(e) => e.preventDefault()}
        >
          {holding ? (started ? 'Holding…' : 'Keep holding') : 'Press & hold'}
        </button>
      ) : (
        <p>The players are holding the line…</p>
      )}
      <p className="muted small">
        {started
          ? 'The clock is running. Nobody knows when it ends.'
          : 'The clock starts once everyone is holding. Keep your thumb on the button.'}
      </p>
    </Card>
  );
}

// ---------- Group Quiz ----------

const LETTERS = ['A', 'B', 'C', 'D'];

function Quiz({ ctx, m }: { ctx: Ctx; m: Extract<MissionPublic, { type: 'quiz' }> }) {
  const me = ctx.view.me;
  const mine = me?.input?.kind === 'answer' ? me.input.option : null;
  const hint = ctx.view.traitor?.quizAnswer;
  const r = m.revealed;
  return (
    <Card>
      <div className="quiz-top">
        <span className="eyebrow">
          Question {m.index + 1} of {m.total}
        </span>
        <span className="eyebrow">Score {m.score}</span>
      </div>
      <h3 className="quiz-q">{m.question.q}</h3>
      <div className="quiz-options">
        {m.question.options.map((opt, i) => {
          const who = r ? Object.entries(r.answers).filter(([, a]) => a === i).map(([id]) => id) : [];
          const cls = r ? `${i === r.correct ? 'right' : ''} ${i === r.majority ? 'majority' : ''}` : mine === i ? 'selected' : '';
          return (
            <button
              key={i}
              className={`quiz-option ${cls}`}
              disabled={!!r || !me?.alive}
              onClick={() => ctx.act({ kind: 'answer', option: i })}
            >
              <span className="letter">
                {LETTERS[i]}
                {/* A tiny mark only Traitors get. */}
                {!r && hint === i && <span className="hint-dot" />}
              </span>
              <span className="opt-text">{opt}</span>
              {r && <span className="who">{who.map((id) => (isMe(ctx, id) ? 'You' : ctx.name(id))).join(', ')}</span>}
            </button>
          );
        })}
      </div>
      {r ? (
        <>
          <p className={`result ${r.groupCorrect ? 'good' : 'bad'}`}>
            {r.majority == null
              ? 'Nobody answered.'
              : r.groupCorrect
                ? `The group said ${LETTERS[r.majority]}. Correct!`
                : `The group said ${LETTERS[r.majority]}. Wrong, it was ${LETTERS[r.correct]}.`}
            {r.randomTieBreak && <span className="muted small"> (tied, so chance picked the group answer)</span>}
          </p>
          <button className="primary" onClick={() => ctx.act({ kind: 'next' })}>
            {m.index + 1 >= m.total ? 'See the result' : 'Next question'}
          </button>
        </>
      ) : (
        <Progress ctx={ctx} verb="answered" />
      )}
    </Card>
  );
}

// ---------- result ----------

export function MissionResult({ ctx }: { ctx: Ctx }) {
  const ph = ctx.view.phase;
  if (ph.type !== 'missionResult') return null;
  const me = ctx.view.me;
  const t = ctx.view.traitor;
  return (
    <>
      <Card className="center">
        <div className="eyebrow">{MISSION_NAMES[ph.mission]}</div>
        <h2 className={`title ${ph.success ? 'good' : 'bad'}`}>{ph.success ? 'Mission succeeded' : 'Mission failed'}</h2>
        <p>{ph.summary}</p>
        <p className="reward">
          {ph.shieldGiven
            ? '🛡 A Shield has been secretly given to one player.'
            : ph.success
              ? 'But no Shield was given out… The Traitors completed their secret objective.'
              : 'No Shield will be given out.'}
        </p>
      </Card>
      {me && (
        <Card>
          <HoldToView label="Hold to check privately">
            {me.shield ? (
              <div className="good">🛡 You have the Shield. You can’t be murdered tonight. Keep it secret, or don’t…</div>
            ) : (
              <div>You don’t have the Shield.</div>
            )}
            {t?.objective && (
              <div className="small traitor">
                Traitor objective {t.objective.achieved ? 'completed ✔' : 'not completed ✘'}
              </div>
            )}
          </HoldToView>
        </Card>
      )}
      <Card>
        <button className="primary" onClick={() => ctx.act({ kind: 'continue' })}>
          Go to the Round Table
        </button>
        <p className="muted small center-text">Anyone can press this once the group is ready.</p>
      </Card>
    </>
  );
}
