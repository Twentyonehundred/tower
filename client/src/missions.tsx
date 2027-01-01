import { useEffect, useState } from 'react';
import { MISSION_NAMES } from '../../shared/names.ts';
import type { MissionPublic, MissionType } from '../../shared/types.ts';
import { Card, HoldToView, PlayerPicker, Progress, ReadyButton, Spotlight, alivePlayers, isMe, type Ctx } from './ui.tsx';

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
  balloon: [
    'The balloon goes round the table. On your turn, pump it 1, 2 or 3 times. Every pump adds £100.',
    'Everyone privately gets a rough idea of when it bursts. Traitors know exactly.',
    'Anyone can vote to cash in at any time. Once more than half agree, the money goes in the pot. Pass 10 pumps to succeed. If it bursts, you get nothing.',
    'The Traitors want it to burst.',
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
        <p className="reward">Every mission adds money to the pot. The winners take it all at the end.</p>
        <p className="reward">Succeed and a Shield will be secretly given to one player. It protects them from murder tonight.</p>
        {ph.mission !== 'balloon' && (
          <p className="muted small">The Traitors may have a secret objective. If they complete it, no Shield is given.</p>
        )}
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
    case 'balloon':
      return <Balloon ctx={ctx} m={m} />;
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

// ---------- The Balloon ----------

function Balloon({ ctx, m }: { ctx: Ctx; m: Extract<MissionPublic, { type: 'balloon' }> }) {
  const me = ctx.view.me;
  const hint = me?.balloonHint;
  const traitor = !!ctx.view.traitor;
  const current = m.order[m.turn];
  const currentAway = !ctx.view.players.find((p) => p.id === current)?.connected;
  const currentBot = !!ctx.view.players.find((p) => p.id === current)?.bot;
  const myTurn = isMe(ctx, current) || (!!me?.alive && (currentAway || currentBot));
  const [busy, setBusy] = useState(false);
  const iVoted = !!me && m.cashVotes.includes(me.id);
  const voters = alivePlayers(ctx).filter((p) => p.connected).length;
  const needed = Math.floor(voters / 2) + 1;
  const value = m.pumps * m.pumpValue;
  // The balloon grows with each pump; past the target it starts to look tense.
  const size = 56 + Math.min(m.pumps, 26) * 4;
  const pastTarget = m.pumps >= m.target;

  const pump = (count: number) => {
    setBusy(true);
    ctx.act({ kind: 'pump', count }).finally(() => setBusy(false));
  };

  return (
    <>
      <Card className="center">
        <div className="eyebrow">The Balloon</div>
        <div className="balloon-stage">
          <div
            className={`balloon ${pastTarget ? 'tense' : ''}`}
            key={m.pumps}
            style={{ width: size, height: size * 1.18 }}
          >
            <span className="balloon-count">{m.pumps}</span>
          </div>
          <div className="balloon-string" />
        </div>
        <div className="balloon-value">£{value.toLocaleString()}</div>
        <div className="balloon-bar">
          <div style={{ width: `${Math.min(100, (m.pumps / m.target) * 100)}%` }} />
        </div>
        <p className="muted small">
          {pastTarget ? `Past the ${m.target}-pump line. Cash in now and it’s a success.` : `${m.target - m.pumps} more pump${m.target - m.pumps === 1 ? '' : 's'} to reach the line.`}
        </p>
      </Card>

      <Card className="center">
        <Spotlight ctx={ctx} id={current} caption={isMe(ctx, current) ? 'Your turn to pump' : 'Pumping now'} />
        {myTurn && me?.alive ? (
          <>
            {!isMe(ctx, current) && <p className="muted small">{ctx.name(current)} is {currentBot ? 'a bot' : 'away'}, so anyone can pump for them.</p>}
            <div className="pump-row">
              {Array.from({ length: m.maxPerTurn }, (_, i) => i + 1).map((n) => (
                <button key={n} className="pump" disabled={busy} onClick={() => pump(n)}>
                  Pump ×{n}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="muted small">Watch how much they pump. Does it match what they said?</p>
        )}
      </Card>

      {hint && (
        <Card>
          <HoldToView label="Hold to see when it might burst">
            {traitor ? (
              <>
                <div className="eyebrow traitor">You know exactly</div>
                <div>It bursts on pump <b>{hint[0]}</b>.</div>
              </>
            ) : (
              <>
                <div className="eyebrow faithful">Your hint</div>
                <div>
                  It bursts somewhere between <b>{hint[0]}</b> and <b>{hint[1]}</b> pumps.
                </div>
                <div className="muted small">Everyone’s range is different. Share yours, or don’t.</div>
              </>
            )}
          </HoldToView>
        </Card>
      )}

      <Card>
        <div className="eyebrow">
          Cash in: {m.cashVotes.length} of {needed} needed
        </div>
        {m.cashVotes.length ? (
          <div className="chips">
            {m.cashVotes.map((id) => (
              <span key={id} className="chip">
                {ctx.name(id)}
              </span>
            ))}
          </div>
        ) : (
          <p className="muted small">Nobody wants to stop yet.</p>
        )}
        {me?.alive && (
          <button className={iVoted ? 'secondary' : 'primary'} onClick={() => ctx.act({ kind: 'cash', on: !iVoted })}>
            {iVoted ? 'Take back my vote' : `Cash in £${value.toLocaleString()}`}
          </button>
        )}
        {m.log.length > 0 && (
          <ul className="balloon-log small muted">
            {m.log
              .slice(-6)
              .reverse()
              .map((l, i) => (
                <li key={m.log.length - i}>
                  {ctx.name(l.player)} pumped ×{l.pumps}
                </li>
              ))}
          </ul>
        )}
      </Card>
    </>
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
        <p className={`pot-gain ${ph.potGain ? 'good' : 'muted'}`}>
          {ph.potGain ? `+£${ph.potGain.toLocaleString()} to the pot` : 'Nothing added to the pot'}
        </p>
        <div className="muted small">Pot now £{ctx.view.pot.toLocaleString()}</div>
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
