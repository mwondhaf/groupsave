// Constitution, members and roles, invites, and the payout-order draw (T031).
import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { errorText, useCall, useRegister } from '../api'
import { isYearOld } from '../../amplify/functions/record-entry/rules'
import GroupNav from './GroupNav'
import { formatUGX, t } from '../i18n'

export default function Rules({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)
  const [link, setLink] = useState<string>()
  const [copied, setCopied] = useState(false)

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, constitution: c, members } = reg
  const me = members.find((m) => m.userId === userId)
  const treasurer = me?.role === 'TREASURER'
  const started = !!group.currentCycle
  const name = (id: string) => members.find((m) => m.userId === id)?.displayName ?? '?'

  function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const email = String(f.get('email') ?? '').trim().toLowerCase()
    action.mutate(
      { name: 'inviteMember', args: { groupId, role: String(f.get('role')), email: email || undefined } },
      {
        onSuccess: (r) => {
          setLink(`${location.origin}${location.pathname}${r.link}`)
          setCopied(false)
        },
      },
    )
  }

  return (
    <main>
      <GroupNav groupId={groupId} />
      <h1>{group.name} — {t('rules.title')}</h1>
      <p className="hint">{t('rules.version', { v: c.version })}</p>
      {action.error && <p role="alert" className="error">{errorText(action.error)}</p>}

      <dl className="facts">
        <dt>{t('form.contribution')}</dt><dd>{formatUGX(c.contributionAmount)} · {t(`freq.${c.frequency}`)}</dd>
        <dt>{t('form.deadlineDays')}</dt><dd>{c.deadlineDayOffset}</dd>
        <dt>{t('form.lateFine')}</dt><dd>{formatUGX(c.lateFine)}</dd>
        <dt>{t('form.levy')}</dt><dd>{formatUGX(c.welfareLevy)}</dd>
        <dt>{t('form.signatories')}</dt><dd>{c.signatoriesRequired}</dd>
        {c.exitRules && (<><dt>{t('form.exitRules')}</dt><dd>{c.exitRules}</dd></>)}
      </dl>

      <h2>{t('rules.members')} ({members.length})</h2>
      <ul className="list">
        {members.map((m) => (
          <li key={m.userId}>
            {m.displayName} · {t(`role.${m.role}`)} · {t(`status.${m.status}`)}
            {treasurer && !started && (
              <select
                aria-label={t('rules.makeRole')}
                value={m.role}
                onChange={(e) => action.mutate({ name: 'assignRole', args: { groupId, userId: m.userId, role: e.target.value } })}
              >
                {['MEMBER', 'TREASURER', 'SIGNATORY'].map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
              </select>
            )}
          </li>
        ))}
      </ul>

      {(c.payoutOrder?.length ?? 0) > 0 && (
        <>
          <h2>{t('rules.payoutOrder')}</h2>
          <ol>{c.payoutOrder!.filter(Boolean).map((u) => <li key={u}>{name(u!)}</li>)}</ol>
          {c.lotterySeed && <p className="hint">{t('rules.seed', { seed: c.lotterySeed })}</p>}
        </>
      )}

      {group.currentCycle && <p><Link to="/g/$groupId/votes" params={{ groupId }}>{t('rules.propose')} →</Link></p>}

      {/* FR-012 phase 3: a member may have their own payout invested instead of paid out. */}
      {me && me.status !== 'EXITED' && isYearOld(group.startedAt, new Date()) && (
        <label className="row">
          <input
            type="checkbox"
            checked={!!me.investPayout}
            disabled={action.isPending || !navigator.onLine}
            onChange={(e) => action.mutate({ name: 'setInvestPayout', args: { groupId, investPayout: e.target.checked } })}
          />
          {t('rules.investPayout')}
        </label>
      )}

      {treasurer && (
        <>
          {!started && (
            <button disabled={action.isPending} onClick={() => action.mutate({ name: 'drawPayoutOrder', args: { groupId } })}>{t('rules.draw')}</button>
          )}
          <form onSubmit={invite} className="form">
            <h2>{t('rules.invite')}</h2>
            <label>{t('rules.inviteEmail')}<input name="email" type="email" /></label>
            <label>
              {t('rules.makeRole')}
              <select name="role" defaultValue="MEMBER">
                {['MEMBER', 'TREASURER', 'SIGNATORY'].map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
              </select>
            </label>
            <button type="submit" disabled={action.isPending}>{t('rules.invite')}</button>
          </form>
          {link && (
            <p>
              {t('rules.inviteLink')} <code className="break">{link}</code>{' '}
              <button className="secondary" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}>
                {copied ? t('rules.copied') : t('rules.copy')}
              </button>
            </p>
          )}
        </>
      )}
    </main>
  )
}
