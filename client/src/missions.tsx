import { useEffect, useState } from 'react';
import { MISSION_NAMES } from '../../shared/names.ts';
import type { MissionPublic, MissionType } from '../../shared/types.ts';
import { Card, HoldToView, PlayerPicker, Progress, ReadyButton, Spotlight, alivePlayers, isMe, MoveOn, type Ctx } from './ui.tsx';

const ICONS: Record<MissionType, string> = { envelopes: '✉️', vault: '🔐', balloon: '🎈', quiz: '❓' };

const RULES: Record<MissionType, string[]> = {
  envelopes: ['👑 The Leader picks a team', '🤫 Team picks ✅ or ❌ in secret', '❌ One sabotage = fail', '🗡️ Only Traitors can sabotage'],
  vault: ['🔢 Two people share each digit', '🗣️ Say yours out loud', '🤔 Different answers? Someone lied!', '🔑 The Keyholder gets 3 tries'],
  balloon: ['🎈 Take turns to pump', '💰 Cash in before it pops!', '✅ 10+ pumps to win', '🗡️ Traitors want it to pop'],
  quiz: ['❓ 5 questions', '👥 The most popular answer counts', '✅ Get 3 right to win', '🗡️ Traitors know the answers!'],
};

export function MissionBriefing({ ctx }: { ctx: Ctx }) {
  const ph = ctx.view.phase;
  if (ph.type !== 'missionBriefing') return null;
  const t = ctx.view.traitor;
  return (
    <>
      <Card className="center">
        <div className="mission-icon">{ICONS[ph.mission]}</div>
        <h2 className="title">{MISSION_NAMES[ph.mission]}</h2>
        <ul className="rules">
          {RULES[ph.mission].map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="reward">Win = 💰 + 🛡 Shield</p>
      </Card>
      {ctx.view.me && (
        <Card>
          <HoldToView label="Hold: secret job">
            {t ? (
              <div className="big-line traitor">🗡️ {t.objective ? t.objective.text : 'Sabotage it, or play along'}</div>
            ) : (
              <div className="big-line faithful">🛡 Do your best!</div>
            )}
          </HoldToView>
        </Card>
      )}
      <Card>
        <ReadyButton ctx={ctx} label="✅ Ready" />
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
        <Spotlight ctx={ctx} id={m.leader} caption="👑 Leader" />
        {iLead ? (
          <>
            <p className="big-line center-text">
              Pick {m.teamSize} players{!isMe(ctx, m.leader) && ` (for ${ctx.name(m.leader)})`}
            </p>
            <PlayerPicker
              ctx={ctx}
              options={alivePlayers(ctx).map((p) => p.id)}
              selected={team}
              onPick={(id) => setTeam((t) => (t.includes(id) ? t.filter((x) => x !== id) : t.length < m.teamSize ? [...t, id] : t))}
            />
            <button className="primary" disabled={team.length !== m.teamSize} onClick={() => ctx.act({ kind: 'team', ids: team })}>
              {team.length === m.teamSize ? '✅ Send team' : `Pick ${m.teamSize - team.length} more`}
            </button>
          </>
        ) : (
          <p className="big-line center-text">👑 Picking {m.teamSize}… tell them who!</p>
        )}
      </Card>
    );
  }

  const onTeam = !!me && m.team.includes(me.id);
  const choice = me?.input?.kind === 'envelope' ? me.input.choice : null;
  return (
    <Card>
      <div className="eyebrow">Team</div>
      <div className="chips">
        {m.team.map((id) => (
          <span key={id} className={`chip ${ctx.view.submitted.includes(id) ? 'done' : ''}`}>
            {isMe(ctx, id) ? 'You' : ctx.name(id)} {ctx.view.submitted.includes(id) ? '✉' : '…'}
          </span>
        ))}
      </div>
      {onTeam && me?.alive ? (
        choice ? (
          <p className="big-line center-text">✉️ Sealed!</p>
        ) : (
          <>
            <p className="big-line center-text">🤫 Pick in secret</p>
            {note && <p className="faithful center-text">🛡 Faithful can only pick Succeed</p>}
            <div className="picker">
              <button className="pick big-pick" onClick={() => ctx.act({ kind: 'envelope', choice: 'succeed' })}>
                ✅ Succeed
              </button>
              {/* Faithful players see exactly the same buttons; theirs just explains privately. */}
              <button
                className="pick big-pick"
                onClick={() => (me.role === 'traitor' ? ctx.act({ kind: 'envelope', choice: 'sabotage' }) : setNote(true))}
              >
                ❌ Sabotage
              </button>
            </div>
          </>
        )
      ) : (
        <p className="big-line center-text">✉️ Team is picking…</p>
      )}
      <Progress ctx={ctx} ids={m.team} verb="✉️" />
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
          <HoldToView label="Hold: your digit">
            <div className="vault-mine">
              {me.vaultDigits.map((d) => (
                <div key={d.position} className="vault-digit-row">
                  <span className="big-line">Box {d.position + 1} =</span> <span className="vault-digit">{d.digit}</span>
                  <div className="muted">👥 Someone else has it too</div>
                  {d.fake != null && (
                    <div className="traitor">
                      🗡️ Lie? Say <strong>{d.fake}</strong>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </HoldToView>
        </Card>
      )}
      <Card>
        <Spotlight ctx={ctx} id={m.keyholder} caption="🔑 Keyholder" />
        <div className="vault-slots">
          {Array.from({ length: m.length }, (_, i) => (
            <span key={i} className="slot">
              {i + 1}
            </span>
          ))}
        </div>
        {m.attempts.map((a, i) => (
          <div key={i} className="vault-attempt">
            <span className="muted">#{i + 1}</span>
            {a.code.map((d, j) => (
              <span key={j} className={`slot ${a.correct[j] ? 'right' : 'wrong'}`}>
                {d}
              </span>
            ))}
          </div>
        ))}
        <p className="big-line center-text">
          {attemptsLeft} {attemptsLeft === 1 ? 'try' : 'tries'} left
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
                🔓 Try
              </button>
            </div>
          </>
        )}
        {!iHoldKey && <p className="big-line center-text">🗣️ Say your digit!</p>}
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
        <p className={`big-line ${pastTarget ? 'good' : ''}`}>{pastTarget ? '✅ Safe to cash in!' : `${m.target - m.pumps} more to win`}</p>
      </Card>

      <Card className="center">
        <Spotlight ctx={ctx} id={current} caption={isMe(ctx, current) ? '🎈 Your turn!' : '🎈 Pumping'} />
        {myTurn && me?.alive && (
          <>
            {!isMe(ctx, current) && <p className="muted">For {ctx.name(current)}</p>}
            <div className="pump-row">
              {Array.from({ length: m.maxPerTurn }, (_, i) => i + 1).map((n) => (
                <button key={n} className="pump" disabled={busy} onClick={() => pump(n)}>
                  +{n}
                </button>
              ))}
            </div>
          </>
        )}
      </Card>

      {hint && (
        <Card>
          <HoldToView label="Hold: when does it pop?">
            {traitor ? (
              <div className="big-line traitor">💥 Pops at {hint[0]}</div>
            ) : (
              <div className="big-line">
                💥 Pops between {hint[0]} and {hint[1]}
              </div>
            )}
          </HoldToView>
        </Card>
      )}

      <Card>
        <div className="row">
          <span className="eyebrow">💰 Cash in?</span>
          <span className="count">
            {m.cashVotes.length}/{needed}
          </span>
        </div>
        {m.cashVotes.length > 0 && (
          <div className="chips">
            {m.cashVotes.map((id) => (
              <span key={id} className="chip">
                {isMe(ctx, id) ? 'You' : ctx.name(id)}
              </span>
            ))}
          </div>
        )}
        {me?.alive && (
          <button className={iVoted ? 'secondary' : 'primary'} onClick={() => ctx.act({ kind: 'cash', on: !iVoted })}>
            {iVoted ? '↩️ Undo' : `💰 Cash in £${value.toLocaleString()}`}
          </button>
        )}
        {m.log.length > 0 && (
          <ul className="balloon-log muted">
            {m.log
              .slice(-6)
              .reverse()
              .map((l, i) => (
                <li key={m.log.length - i}>
                  {isMe(ctx, l.player) ? 'You' : ctx.name(l.player)} +{l.pumps}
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
          ❓ {m.index + 1}/{m.total}
        </span>
        <span className="eyebrow">✅ {m.score}</span>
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
            {r.majority == null ? '🤷 No answer' : r.groupCorrect ? `✅ ${LETTERS[r.majority]} is right!` : `❌ Wrong! It was ${LETTERS[r.correct]}`}
            {r.randomTieBreak && <span className="muted"> (tie 🎲)</span>}
          </p>
          <MoveOn ctx={ctx} kind="next" label={m.index + 1 >= m.total ? '🏁 Result' : '➡️ Next question'} />
        </>
      ) : (
        <Progress ctx={ctx} />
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
        <div className="eyebrow">
          {ICONS[ph.mission]} {MISSION_NAMES[ph.mission]}
        </div>
        <h2 className={`title huge ${ph.success ? 'good' : 'bad'}`}>{ph.success ? '🎉 Success!' : '💥 Failed'}</h2>
        <p className="muted">{ph.summary}</p>
        <p className={`pot-gain ${ph.potGain ? 'good' : 'muted'}`}>{ph.potGain ? `+£${ph.potGain.toLocaleString()} 💰` : '+£0'}</p>
        <p className="reward">
          {ph.shieldGiven ? '🛡 Someone got a Shield!' : ph.success ? '🗡️ The Traitors blocked the Shield!' : 'No Shield'}
        </p>
      </Card>
      {me && (
        <Card>
          <HoldToView label="Hold: got the Shield?">
            {me.shield ? <div className="big-line good">🛡 Yes! You’re safe tonight</div> : <div className="big-line">No Shield</div>}
            {t?.objective && <div className="traitor">🗡️ Secret job {t.objective.achieved ? '✅' : '❌'}</div>}
          </HoldToView>
        </Card>
      )}
      <Card>
        <MoveOn ctx={ctx} label="▶️ Round Table" />
      </Card>
    </>
  );
}
