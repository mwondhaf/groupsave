// Unit trust (T044, FR-009–FR-011): locked state, deposits, statement values, growth, notice,
// withdrawal requests with signatory approvals, review-due banner.
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useState, type FormEvent } from 'react'
import { errorText, queueWrite, receiptUrl, useCall, useRegister } from '../api'
import { approvalsCount, live, METHODS, txnRequired, utBookValue, utLockReason, utValue, welfare } from '../server/rules'
import { formatDate, formatUGX, t } from '../i18n'
import { resizeImage } from '../lib/resizeImage'
import GroupNav from './GroupNav'

type Form = 'deposit' | 'valuation' | 'request' | `execute:${string}`

export default function UnitTrust({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)
  const [form, setForm] = useState<Form>()
  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, constitution: c, members, entries, withdrawals, approvals } = reg
  const me = members.find((m) => m.userId === userId && m.status !== 'EXITED')
  const lock = utLockReason(group.rotationsCompleted, members, c.signatoriesRequired)
  const name = (id?: string | null) => members.find((m) => m.userId === id)?.displayName ?? ''
  const book = utBookValue(entries)
  const value = utValue(entries)
  const history = live(entries).filter((e) => e.type.startsWith('UT_')).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
  const signatories = new Set(members.filter((m) => m.role === 'SIGNATORY' && m.status !== 'EXITED').map((m) => m.userId))

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const file = f.get('photo')
    const photo = file instanceof File && file.size ? await resizeImage(file) : undefined
    const amount = Number(f.get('amount'))
    const money = { paymentMethod: String(f.get('method') ?? 'BANK'), transactionId: String(f.get('txn') ?? '').trim() || undefined }
    if (form === 'deposit') void queueWrite(groupId, 'recordEntry', { type: 'UT_DEPOSIT', source: 'WELFARE', amount, ...money }, photo)
    if (form === 'valuation') void queueWrite(groupId, 'recordEntry', { type: 'UT_VALUATION', amount })
    if (form === 'request') action.mutate({ name: 'requestWithdrawal', args: { groupId, amount, reason: String(f.get('reason')).trim() } })
    if (form?.startsWith('execute:')) void queueWrite(groupId, 'recordEntry', { type: 'UT_WITHDRAWAL', refId: form.slice(8), amount, ...money }, photo)
    setForm(undefined)
  }

  return (
    <main>
      <GroupNav groupId={groupId} />
      <h1>{t('ut.title')}</h1>
      <p className="banner">{t('ut.notice')}</p>
      {group.reviewDue && <p className="banner warn">{t('ut.reviewDue')}</p>}
      {action.error && <p role="alert" className="error">{errorText(action.error)}</p>}

      {lock ? (
        <p>{t('ut.locked', { reason: t(`ut.lock.${lock}`) })}</p>
      ) : (
        <>
          <div className="totals">
            <div><span>{t('ut.deposited')}</span><strong>{formatUGX(book)}</strong></div>
            <div><span>{t('ut.value')}</span><strong>{value == null ? t('ut.noValue') : formatUGX(value)}</strong></div>
            {value != null && (
              <div><span>{t('ut.growth')}</span><strong>{value - book >= 0 ? '+' : '−'}{formatUGX(Math.abs(value - book))}</strong></div>
            )}
          </div>

          {me?.role === 'TREASURER' && (
            <div className="row noprint">
              <Button onClick={() => setForm('deposit')}>{t('ut.deposit')}</Button>
              <Button className="secondary" onClick={() => setForm('valuation')}>{t('ut.valuation')}</Button>
              <Button className="secondary" disabled={!navigator.onLine} onClick={() => setForm('request')}>{t('ut.request')}</Button>
            </div>
          )}
          {form && (
            <form className="form" onSubmit={submit}>
              <label>
                {t('field.amount')}
                <Input name="amount" type="number" min={form === 'valuation' ? 0 : 1} step={1} required inputMode="numeric"
                  max={form === 'deposit' ? welfare(entries) : undefined}
                  defaultValue={form.startsWith('execute:') ? withdrawals.find((w) => w.id === form.slice(8))?.amount.toString() : undefined} />
              </label>
              {form === 'request' && <label>{t('field.reason')}<Input name="reason" required maxLength={200} /></label>}
              {(form === 'deposit' || form.startsWith('execute:')) && <MoneyFields />}
              <div className="row">
                <Button type="submit">{t('form.save')}</Button>
                <Button type="button" className="secondary" onClick={() => setForm(undefined)}>{t('form.cancel')}</Button>
              </div>
            </form>
          )}
        </>
      )}

      {withdrawals.length > 0 && (
        <>
          <h2>{t('ut.requests')}</h2>
          <ul className="list">
            {[...withdrawals].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((w) => {
              const mine = approvals.filter((a) => a.requestId === w.id && signatories.has(a.signatoryUserId))
              const approvedByMe = mine.some((a) => a.signatoryUserId === userId)
              return (
                <li key={w.id}>
                  <div className="row spread">
                    <span>{formatUGX(w.amount)} · {w.reason}</span>
                    <em>{t(`ut.status.${w.status}`)}</em>
                  </div>
                  <small className="hint">{t('ut.approvals', { n: approvalsCount(mine), required: c.signatoriesRequired })}</small>
                  <div className="row noprint">
                    {me?.role === 'SIGNATORY' && w.status !== 'EXECUTED' && (approvedByMe ? <em>{t('ut.approved')}</em> : (
                      <Button disabled={action.isPending || !navigator.onLine} onClick={() => action.mutate({ name: 'approveWithdrawal', args: { requestId: w.id } })}>{t('ut.approve')}</Button>
                    ))}
                    {me?.role === 'TREASURER' && w.status === 'APPROVED' && (
                      <Button onClick={() => setForm(`execute:${w.id}`)}>{t('ut.execute')}</Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {history.length > 0 && (
        <>
          <h2>{t('ut.history')}</h2>
          <ul className="list">
            {history.map((e) => (
              <li key={e.id}>
                <div className="row spread">
                  <span>{t(`type.${e.type}`)}{e.userId ? ` · ${name(e.userId)}` : ''}{e.source ? ` (${t(`source.${e.source}`)})` : ''}</span>
                  <strong>{formatUGX(e.amount)}</strong>
                </div>
                <small className="hint">{formatDate(e.recordedAt)}{e.reason ? ` · ${e.reason}` : ''}</small>
                {e.receiptKey && (
                  <Button className="link" onClick={() => receiptUrl(groupId, e.receiptKey!).then((u) => window.open(u, '_blank', 'noopener'))}>{t('reg.receipt')}</Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  )
}

function MoneyFields() {
  const [method, setMethod] = useState('BANK')
  return (
    <>
      <label>
        {t('pay.method')}
        <select name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
          {METHODS.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}
        </select>
      </label>
      {method !== 'CASH' && <label>{t('pay.txn')}<Input name="txn" required={txnRequired(method)} maxLength={40} /></label>}
      <label>{t('pay.photo')}<input name="photo" type="file" accept="image/*" capture="environment" /></label>
    </>
  )
}
