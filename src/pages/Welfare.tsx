// Welfare fund (T039, FR-008): balance, money in and out, covers being repaid, and recording
// payouts/covers that a vote approved.
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { useState, type FormEvent } from 'react'
import { queueWrite, useRegister, type Proposal } from '../api'
import { live, METHODS, proposalUsed, txnRequired, welfare } from '../server/rules'
import { formatDate, formatMoney, t } from '../i18n'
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
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight">{t('welfare.title')}</h1>
      <Card><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('welfare.balance')}</span><strong className="font-serif text-3xl">{formatMoney(welfare(entries))}</strong></CardContent></Card>

      {approved.length > 0 && (
        <>
          <h2 className="font-serif text-2xl">{t('welfare.approved')}</h2>
          <div className="flex flex-col gap-2">
            {approved.map((p) => (
              <Card key={p.id}><CardContent className="flex flex-col gap-2">
                <span>{describe(p, name)}</span>
                {treasurer && recording !== p.id && (
                  <Button onClick={() => setRecording(p.id)}>
                    {t('welfare.record', { kind: t(`type.${p.kind}`), amount: formatMoney(Number(payloadOf(p).amount)) })}
                  </Button>
                )}
                {recording === p.id && <RecordForm p={p} onSubmit={(e) => record(e, p)} onCancel={() => setRecording(undefined)} />}
              </CardContent></Card>
            ))}
          </div>
        </>
      )}

      {covers.length > 0 && (
        <>
          <h2 className="font-serif text-2xl">{t('welfare.coversOwed')}</h2>
          <div className="flex flex-col gap-2">
            {covers.map((c) => <Card key={c.name}><CardContent className="font-serif">{c.name} · {formatMoney(c.owed)}</CardContent></Card>)}
          </div>
        </>
      )}

      <h2 className="font-serif text-2xl">{t('welfare.history')}</h2>
      {history.length === 0 && <Empty><EmptyHeader><EmptyDescription>{t('welfare.empty')}</EmptyDescription></EmptyHeader></Empty>}
      <div className="flex flex-col gap-2">
        {history.map((e) => {
          const out = e.type === 'WELFARE_OUT' || e.type === 'WELFARE_COVER' || e.type === 'UT_DEPOSIT'
          return (
            <Card key={e.id}><CardContent className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-serif">{t(`type.${e.type}`)}{e.userId ? ` · ${name(e.userId)}` : ''}</span>
                <strong>{out ? '−' : '+'}{formatMoney(e.amount)}</strong>
              </div>
              <p className="text-xs tracking-wide text-muted-foreground uppercase">{formatDate(e.recordedAt)}{e.reason ? ` · ${e.reason}` : ''}</p>
            </CardContent></Card>
          )
        })}
      </div>
    </main>
  )
}

function RecordForm({ p, onSubmit, onCancel }: { p: Proposal; onSubmit: (e: FormEvent<HTMLFormElement>) => void; onCancel: () => void }) {
  const [method, setMethod] = useState('CASH')
  const max = Number(payloadOf(p).amount)
  return (
    <form className="flex flex-col gap-3" onSubmit={onSubmit}>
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
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{t('form.save')}</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>{t('form.cancel')}</Button>
      </div>
    </form>
  )
}
