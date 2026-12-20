// Unit trust (T044, FR-009–FR-011): locked state, deposits, statement values, growth, notice,
// withdrawal requests with signatory approvals, review-due banner.
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { errorText, queueWrite, receiptUrl, useCall, useRegister } from '../api'
import { approvalsCount, live, METHODS, txnRequired, utBookValue, utLockReason, utValue, welfare } from '../server/rules'
import { formatDate, formatMoney, t } from '../i18n'
import { resizeImage } from '../lib/resizeImage'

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
    if (form === 'request') action.mutate({ name: 'requestWithdrawal', args: { groupId, amount, reason: String(f.get('reason')).trim() } }, { onSuccess: () => toast.success(t('toast.saved')) })
    if (form?.startsWith('execute:')) void queueWrite(groupId, 'recordEntry', { type: 'UT_WITHDRAWAL', refId: form.slice(8), amount, ...money }, photo)
    if (form === 'deposit' || form === 'valuation' || form?.startsWith('execute:')) toast.success(t('toast.paymentQueued'))
    setForm(undefined)
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-serif text-2xl">{t('ut.title')}</h2>
      <Alert><AlertDescription>{t('ut.notice')}</AlertDescription></Alert>
      {group.reviewDue && <Alert variant="destructive"><AlertDescription>{t('ut.reviewDue')}</AlertDescription></Alert>}
      {action.error && <Alert variant="destructive"><AlertDescription>{errorText(action.error)}</AlertDescription></Alert>}

      {lock ? (
        <p>{t('ut.locked', { reason: t(`ut.lock.${lock}`) })}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Card><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('ut.deposited')}</span><strong className="font-serif text-2xl">{formatMoney(book)}</strong></CardContent></Card>
            <Card><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('ut.value')}</span><strong className="font-serif text-2xl">{value == null ? t('ut.noValue') : formatMoney(value)}</strong></CardContent></Card>
            {value != null && (
              <Card><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('ut.growth')}</span><strong className="font-serif text-2xl">{value - book >= 0 ? '+' : '−'}{formatMoney(Math.abs(value - book))}</strong></CardContent></Card>
            )}
          </div>

          {me?.role === 'TREASURER' && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setForm('deposit')}>{t('ut.deposit')}</Button>
              <Button variant="secondary" onClick={() => setForm('valuation')}>{t('ut.valuation')}</Button>
              <Button variant="secondary" disabled={!navigator.onLine} onClick={() => setForm('request')}>{t('ut.request')}</Button>
            </div>
          )}
          {form && (
            <form className="flex flex-col gap-3" onSubmit={submit}>
              <label>
                {t('field.amount')}
                <Input name="amount" type="number" min={form === 'valuation' ? 0 : 1} step={1} required inputMode="numeric"
                  max={form === 'deposit' ? welfare(entries) : undefined}
                  defaultValue={form.startsWith('execute:') ? withdrawals.find((w) => w.id === form.slice(8))?.amount.toString() : undefined} />
              </label>
              {form === 'request' && <label>{t('field.reason')}<Input name="reason" required maxLength={200} /></label>}
              {(form === 'deposit' || form.startsWith('execute:')) && <MoneyFields />}
              <div className="flex flex-wrap gap-2">
                <Button type="submit">{t('form.save')}</Button>
                <Button type="button" variant="secondary" onClick={() => setForm(undefined)}>{t('form.cancel')}</Button>
              </div>
            </form>
          )}
        </>
      )}

      {withdrawals.length > 0 && (
        <>
          <h2 className="font-serif text-2xl">{t('ut.requests')}</h2>
          <div className="flex flex-col gap-2">
            {[...withdrawals].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((w) => {
              const mine = approvals.filter((a) => a.requestId === w.id && signatories.has(a.signatoryUserId))
              const approvedByMe = mine.some((a) => a.signatoryUserId === userId)
              return (
                <Card key={w.id}><CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-serif">{formatMoney(w.amount)} · {w.reason}</span>
                    <Badge variant="outline">{t(`ut.status.${w.status}`)}</Badge>
                  </div>
                  <p className="text-xs tracking-wide text-muted-foreground uppercase">{t('ut.approvals', { n: approvalsCount(mine), required: c.signatoriesRequired })}</p>
                  <div className="flex flex-wrap gap-2">
                    {me?.role === 'SIGNATORY' && w.status !== 'EXECUTED' && (approvedByMe ? <em>{t('ut.approved')}</em> : (
                      <Button disabled={action.isPending || !navigator.onLine} onClick={() => action.mutate({ name: 'approveWithdrawal', args: { requestId: w.id } }, { onSuccess: () => toast.success(t('toast.saved')) })}>{t('ut.approve')}</Button>
                    ))}
                    {me?.role === 'TREASURER' && w.status === 'APPROVED' && (
                      <Button onClick={() => setForm(`execute:${w.id}`)}>{t('ut.execute')}</Button>
                    )}
                  </div>
                </CardContent></Card>
              )
            })}
          </div>
        </>
      )}

      {history.length > 0 && (
        <>
          <h2 className="font-serif text-2xl">{t('ut.history')}</h2>
          <div className="flex flex-col gap-2">
            {history.map((e) => (
              <Card key={e.id}><CardContent className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif">{t(`type.${e.type}`)}{e.userId ? ` · ${name(e.userId)}` : ''}{e.source ? ` (${t(`source.${e.source}`)})` : ''}</span>
                  <strong>{formatMoney(e.amount)}</strong>
                </div>
                <p className="text-xs tracking-wide text-muted-foreground uppercase">{formatDate(e.recordedAt)}{e.reason ? ` · ${e.reason}` : ''}</p>
                {e.receiptKey && (
                  <Button variant="ghost" onClick={() => receiptUrl(groupId, e.receiptKey!).then((u) => window.open(u, '_blank', 'noopener'))}>{t('reg.receipt')}</Button>
                )}
              </CardContent></Card>
            ))}
          </div>
        </>
      )}
    </section>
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
