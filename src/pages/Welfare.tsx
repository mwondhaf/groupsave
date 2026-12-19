// Welfare fund (T039, FR-008): balance, money in and out, covers being repaid, and recording
// payouts/covers that a vote approved.
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useState, type FormEvent } from 'react'
import { queueWrite, useRegister, type Proposal } from '../api'
import { live, METHODS, proposalUsed, txnRequired, welfare } from '../server/rules'
import { formatDate, formatUGX, t } from '../i18n'
import GroupNav from './GroupNav'
import { describe, payloadOf } from './Votes'

const WELFARE_TYPES = ['LEVY', 'FINE_PAYMENT', 'COVER_REPAYMENT', 'WELFARE_OUT', 'WELFARE_COVER']

export default function Welfare({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error } = useRegister(groupId)
  const [recording, setRecording] = useState<string>()
  if (!reg) return <p>{error ?? t('app.loading')}</p>
  const { entries, members, proposals } = reg
  const name = (id?: unknown) => members.find((m) => m.userId === id)?.displayName ?? '?'
  const treasurer = members.some((m) => m.userId === userId && m.role === 'TREASURER' && m.status !== 'EXITED')
  const l = live(entries)
  const history = l
    .filter((e) => WELFARE_TYPES.includes(e.type) || (e.type === 'UT_DEPOSIT' && e.source === 'WELFARE'))
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
  const covers = members
    .map((m) => {
      const mine = l.filter((e) => e.userId === m.userId)
      const sum = (type: string) => mine.filter((e) => e.type === type).reduce((s, e) => s + e.amount, 0)
      return { name: m.displayName, owed: sum('WELFARE_COVER') - sum('COVER_REPAYMENT') }
    })
    .filter((c) => c.owed > 0)
  const approved = proposals.filter(
    (p) => p.status === 'PASSED' && (p.kind === 'WELFARE_OUT' || p.kind === 'WELFARE_COVER') && !proposalUsed(entries, p.id),
  )

  function record(e: FormEvent<HTMLFormElement>, p: Proposal) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const method = String(f.get('method') ?? '')
    void queueWrite(groupId, 'recordEntry', {
      type: p.kind,
      refId: p.id,
      amount: Number(f.get('amount')),
      ...(p.kind === 'WELFARE_OUT' ? { paymentMethod: method, transactionId: String(f.get('txn') ?? '').trim() || undefined } : {}),
    })
    setRecording(undefined)
  }

  return (
    <main>
      <GroupNav groupId={groupId} />
      <h1>{t('welfare.title')}</h1>
      <div className="totals">
        <div><span>{t('welfare.balance')}</span><strong>{formatUGX(welfare(entries))}</strong></div>
      </div>

      {approved.length > 0 && (
        <>
          <h2>{t('welfare.approved')}</h2>
          <ul className="list">
            {approved.map((p) => (
              <li key={p.id}>
                <span>{describe(p, name)}</span>
                {treasurer && recording !== p.id && (
                  <Button onClick={() => setRecording(p.id)}>
                    {t('welfare.record', { kind: t(`type.${p.kind}`), amount: formatUGX(Number(payloadOf(p).amount)) })}
                  </Button>
                )}
                {recording === p.id && <RecordForm p={p} onSubmit={(e) => record(e, p)} onCancel={() => setRecording(undefined)} />}
              </li>
            ))}
          </ul>
        </>
      )}

      {covers.length > 0 && (
        <>
          <h2>{t('welfare.coversOwed')}</h2>
          <ul className="list">
            {covers.map((c) => <li key={c.name}>{c.name} · {formatUGX(c.owed)}</li>)}
          </ul>
        </>
      )}

      <h2>{t('welfare.history')}</h2>
      {history.length === 0 && <p className="empty">{t('welfare.empty')}</p>}
      <ul className="list">
        {history.map((e) => {
          const out = e.type === 'WELFARE_OUT' || e.type === 'WELFARE_COVER' || e.type === 'UT_DEPOSIT'
          return (
            <li key={e.id}>
              <div className="row spread">
                <span>{t(`type.${e.type}`)}{e.userId ? ` · ${name(e.userId)}` : ''}</span>
                <strong>{out ? '−' : '+'}{formatUGX(e.amount)}</strong>
              </div>
              <small className="hint">{formatDate(e.recordedAt)}{e.reason ? ` · ${e.reason}` : ''}</small>
            </li>
          )
        })}
      </ul>
    </main>
  )
}

function RecordForm({ p, onSubmit, onCancel }: { p: Proposal; onSubmit: (e: FormEvent<HTMLFormElement>) => void; onCancel: () => void }) {
  const [method, setMethod] = useState('CASH')
  const max = Number(payloadOf(p).amount)
  return (
    <form className="form" onSubmit={onSubmit}>
      <label>{t('field.amount')}<Input name="amount" type="number" min={1} max={max} step={1} defaultValue={String(max)} required /></label>
      {p.kind === 'WELFARE_OUT' && (
        <>
          <label>
            {t('pay.method')}
            <select name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}
            </select>
          </label>
          {method !== 'CASH' && <label>{t('pay.txn')}<Input name="txn" required={txnRequired(method)} maxLength={40} /></label>}
        </>
      )}
      <div className="row">
        <Button type="submit">{t('form.save')}</Button>
        <Button type="button" className="secondary" onClick={onCancel}>{t('form.cancel')}</Button>
      </div>
    </form>
  )
}
