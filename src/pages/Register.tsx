// The group register: cycle, pot, who owes what, the ledger, and the treasurer's actions (T032, T033).
import { confirm as ask } from '@ui-sdk/react/alert-dialog'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { errorText, queueWrite, receiptUrl, useRegister, type LedgerRow, type Membership, type Register as Reg } from '../api'
import { confirm, dismiss, type Op, type OutboxItem } from '../offline/outbox'
import GroupNav from './GroupNav'
import {
  cyclesWithoutPayoutTo, investedThisCycle, isReversed, METHODS, owes, owesTotal, payoutAllowed, pot, refundDue, txnRequired, welfare,
} from '../server/rules'
import { formatDate, formatDay, formatUGX, t } from '../i18n'
import { resizeImage } from '../lib/resizeImage'
import { buildCycleSummary, shareToWhatsApp } from '../lib/share'

type Row = Membership & { owed: ReturnType<typeof owes>; total: number; late: boolean; refund: number; invested: number }

function memberRows(reg: Reg): Row[] {
  const { group, constitution: c, members, cycles, entries } = reg
  const n = group.currentCycle ?? 0
  const cycle = cycles.find((x) => x.number === n)
  const pastDeadline = !!cycle && new Date(cycle.deadline) < new Date()
  return members.map((m) => {
    const due = !!cycle && (m.status === 'ACTIVE' || m.status === 'EXITING')
    const cyclesDue = due ? n - (m.joinedCycle ?? 1) + 1 : 0 // same rule as the server (handler.recordPayment)
    const owed = owes(entries, m.userId, n, c, cyclesDue, due)
    const refund = m.status === 'EXITED' ? refundDue(entries, m.userId, cyclesWithoutPayoutTo(cycles, m.userId)) : 0
    const invested = cycle ? investedThisCycle(entries, m.userId, n) : 0 // FR-012: this cycle's invested share
    return { ...m, owed, total: owesTotal(owed), late: pastDeadline && owed.contribution > 0, refund, invested }
  })
}

function exportCsv(reg: Reg, name: (id?: string | null) => string) {
  const cols = ['date', 'synced', 'type', 'member', 'amount', 'cycle', 'method', 'txn', 'payment', 'reason']
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = reg.entries.map((e) =>
    [e.recordedAt, e.syncedAt, t(`type.${e.type}`), name(e.userId), e.amount, e.cycleNumber, e.paymentMethod, e.transactionId, e.paymentId, e.reason]
      .map(esc).join(','),
  )
  const csv = [cols.map((c) => esc(t(`csv.${c}`))).join(','), ...rows].join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv' })) // BOM so Excel reads UTF-8
  a.download = `${reg.group.name}-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function Register({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, offlineSince, outbox, error: loadError } = useRegister(groupId)
  const [paying, setPaying] = useState<string>() // member userId the payment form is open for
  const [error, setError] = useState<string>()

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, constitution: c, members, cycles, entries } = reg
  const name = (id?: string | null) => (id === 'system' ? 'GroupSave' : members.find((m) => m.userId === id)?.displayName ?? '?')
  const me = members.find((m) => m.userId === userId)
  const treasurer = me?.role === 'TREASURER'
  const cycle = cycles.find((x) => x.number === group.currentCycle)
  const rows = memberRows(reg)
  const potNow = cycle ? pot(entries, cycle.number) : 0
  const canPayOut = !!cycle && payoutAllowed(members, entries, cycle.number, c.contributionAmount)

  async function queue(op: Op, args: Record<string, unknown>, photo?: Blob) {
    setError(undefined)
    await queueWrite(groupId, op, args, photo)
  }

  async function submitPayment(e: FormEvent<HTMLFormElement>, m: Row) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const method = String(f.get('method'))
    const file = f.get('photo')
    const photo = file instanceof File && file.size ? await resizeImage(file) : undefined
    await queue('recordPayment', {
      userId: m.userId,
      amount: Number(f.get('amount')),
      paymentMethod: method,
      transactionId: String(f.get('txn') ?? '').trim() || undefined,
    }, photo)
    setPaying(undefined)
  }

  async function openReceipt(key: string) {
    try {
      window.open(await receiptUrl(groupId, key), '_blank', 'noopener')
    } catch (err) {
      setError(errorText(err))
    }
  }

  // Ledger grouped by payment: one card per payment (its parts) or per single entry.
  const groups = new Map<string, LedgerRow[]>()
  for (const e of [...entries].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))) {
    const k = e.paymentId ?? e.id
    groups.set(k, [...(groups.get(k) ?? []), e])
  }

  const share = () =>
    cycle &&
    shareToWhatsApp(
      buildCycleSummary({
        group: group.name,
        cycle: cycle.number,
        recipient: name(cycle.recipientUserId),
        deadline: cycle.deadline,
        members: rows.filter((r) => r.status === 'ACTIVE' || r.status === 'EXITING').map((r) => ({ name: r.displayName, owes: r.owed.contribution, cover: r.owed.cover })),
        pot: potNow,
        welfare: welfare(entries),
      }),
    )

  return (
    <main>
      <GroupNav groupId={groupId} />
      <h1>{group.name}</h1>
      {offlineSince && <p className="banner">{t('app.offline', { time: formatDate(offlineSince) })}</p>}
      {(error || loadError) && <p role="alert" className="error">{error ?? loadError}</p>}

      {!cycle ? (
        <p>{t('reg.noCycle')} <Link to="/g/$groupId/rules" params={{ groupId }}>{t('rules.title')}</Link></p>
      ) : (
        <>
          <p>{t('reg.cycle', { n: cycle.number, name: name(cycle.recipientUserId), deadline: formatDay(cycle.deadline) })}</p>
          <div className="totals">
            <div><span>{t('reg.pot')}</span><strong>{formatUGX(potNow)}</strong></div>
            <div><span>{t('reg.welfare')}</span><strong>{formatUGX(welfare(entries))}</strong></div>
          </div>
          <div className="row noprint">
            <Button className="secondary" onClick={share}>{t('reg.share')}</Button>
            <Button className="secondary" onClick={() => exportCsv(reg, name)}>{t('reg.export')}</Button>
            <Button className="secondary" onClick={() => window.print()}>{t('reg.print')}</Button>
          </div>
        </>
      )}

      {outbox.length > 0 && (
        <ul className="list outbox">
          {outbox.map((i) => <OutboxRow key={i.id} item={i} name={name} />)}
        </ul>
      )}

      <ul className="list members">
        {rows.map((m) => (
          <li key={m.userId} className={m.late ? 'late' : undefined}>
            <div className="row spread">
              <strong>{m.displayName}</strong>
              <span>
                {m.status !== 'ACTIVE' && <em>{t(`status.${m.status}`)} · </em>}
                {m.total === 0 ? (cycle && m.status !== 'EXITED' && m.status !== 'WAITING' ? <span className="pill ok">{t('reg.paidInFull')}</span> : '') : (
                  <>
                    {m.late && <><span className="pill late">{t('reg.late')}</span>{' '}</>}
                    {t('reg.owes')} {formatUGX(m.total)}
                  </>
                )}
                {m.refund > 0 && ` · ${t('reg.refundDue', { amount: formatUGX(m.refund) })}`}
                {m.invested > 0 && ` · ${t('reg.invested', { amount: formatUGX(m.invested) })}`}
              </span>
            </div>
            {m.total > 0 && (
              <small className="hint">
                {[
                  m.owed.contribution && t('reg.contributionOwed', { amount: formatUGX(m.owed.contribution) }),
                  m.owed.levy && t('reg.levyOwed', { amount: formatUGX(m.owed.levy) }),
                  m.owed.fines && t('reg.finesOwed', { amount: formatUGX(m.owed.fines) }),
                  m.owed.cover && t('reg.coverOwed', { amount: formatUGX(m.owed.cover) }),
                ].filter(Boolean).join(' · ')}
              </small>
            )}
            {treasurer && cycle && (
              <div className="row noprint">
                {m.total > 0 && paying !== m.userId && <Button onClick={() => setPaying(m.userId)}>{t('reg.recordPayment')}</Button>}
                {m.refund > 0 && (
                  <Button className="secondary" onClick={() => {
                    const amount = Number(prompt(t('pay.amount'), String(m.refund)))
                    if (amount > 0) void queue('recordEntry', { type: 'REFUND', userId: m.userId, amount, paymentMethod: 'CASH' })
                  }}>{t('reg.recordRefund')}</Button>
                )}
                {(m.status === 'ACTIVE' || m.status === 'WAITING') && m.userId !== userId && (
                  <Button className="secondary" onClick={() => confirmThen(t('reg.exitConfirm', { name: m.displayName }), () => queue('exitMember', { userId: m.userId }))}>
                    {t('reg.exit')}
                  </Button>
                )}
              </div>
            )}
            {paying === m.userId && (
              <form className="form" onSubmit={(e) => submitPayment(e, m)}>
                <PaymentFields m={m} />
                <div className="row">
                  <Button type="submit">{t('form.save')}</Button>
                  <Button type="button" className="secondary" onClick={() => setPaying(undefined)}>{t('form.cancel')}</Button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>

      {treasurer && cycle && (
        <Button
          disabled={!canPayOut || potNow === 0}
          title={canPayOut ? undefined : t('error.PAYOUT_BLOCKED')}
          onClick={() => queue('recordEntry', { type: 'PAYOUT', amount: potNow, paymentMethod: 'CASH' })}
        >
          {t('reg.recordPayout', { amount: formatUGX(potNow) })}
        </Button>
      )}
      {treasurer && cycle && !canPayOut && <p className="hint">{t('error.PAYOUT_BLOCKED')}</p>}

      <h2>{t('reg.ledger')}</h2>
      <ul className="list ledger">
        {[...groups.entries()].map(([k, parts]) => {
          const first = parts[0]
          const reversed = isReversed(entries, first.id)
          return (
            <li key={k} className={reversed ? 'reversed' : undefined}>
              <div className="row spread">
                <span>{name(first.userId)} · {parts.map((p) => `${t(`type.${p.type}`)} ${formatUGX(p.amount)}`).join(' + ')}</span>
                {reversed && <em>{t('reg.reversed')}</em>}
              </div>
              <small className="hint">
                {first.paymentMethod && `${t(`method.${first.paymentMethod}`)} `}
                {first.transactionId && `· ${first.transactionId} `}
                · {t('reg.recordedSynced', { recorded: formatDate(first.recordedAt), synced: first.syncedAt ? formatDate(first.syncedAt) : '—' })}
                {first.reason && ` · ${first.reason}`}
              </small>
              <div className="row noprint">
                {first.receiptKey && <Button className="link" onClick={() => openReceipt(first.receiptKey!)}>{t('reg.receipt')}</Button>}
                {treasurer && !reversed && first.type !== 'REVERSAL' && first.type !== 'PAYOUT' && (
                  <Button className="link" onClick={() => {
                    const reason = prompt(t('reg.reverseReason'))?.trim()
                    if (reason) void queue('reverseEntry', { targetId: k, reason })
                  }}>{t('reg.reverse')}</Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </main>
  )
}

/** In-app confirm (ui-sdk alert dialog, rendered by the root's OverlayHost). */
async function confirmThen(message: string, fn: () => unknown) {
  if (await ask({ title: message, confirmLabel: t('form.yes'), cancelLabel: t('form.cancel') })) await fn()
}

function PaymentFields({ m }: { m: Row }) {
  const [method, setMethod] = useState(m.lastPaymentMethod ?? 'CASH')
  return (
    <>
      <label>{t('pay.amount')}<Input name="amount" type="number" min={1} max={m.total} step={1} defaultValue={String(m.total)} required inputMode="numeric" /></label>
      <label>
        {t('pay.method')}
        <select name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
          {METHODS.map((x) => <option key={x} value={x}>{t(`method.${x}`)}</option>)}
        </select>
      </label>
      {method !== 'CASH' && (
        <label>{t('pay.txn')}<Input name="txn" required={txnRequired(method)} autoCapitalize="characters" maxLength={40} /></label>
      )}
      <label>{t('pay.photo')}<input name="photo" type="file" accept="image/*" capture="environment" /></label>
    </>
  )
}

function OutboxRow({ item, name }: { item: OutboxItem; name: (id?: string | null) => string }) {
  const a = item.args as { userId?: string; amount?: number; type?: string }
  const label = `${name(a.userId)} ${a.amount ? formatUGX(a.amount) : ''} ${a.type ? t(`type.${a.type}`) : ''}`
  if (item.status === 'REJECTED') {
    return (
      <li className="rejected">
        {label} — {t('reg.rejected', { reason: t(`error.${item.error}`, { detail: '' }) })}
        <div className="row">
          {item.error === 'POSSIBLE_DUPLICATE' && <Button onClick={() => confirm(item.id)}>{t('reg.saveAnyway')}</Button>}
          <Button className="secondary" onClick={() => dismiss(item.id)}>{t('reg.dismiss')}</Button>
        </div>
      </li>
    )
  }
  if (item.status === 'SENT_NO_PHOTO') {
    return (
      <li>
        {label} — {t('reg.noPhoto')} <Button className="secondary" onClick={() => dismiss(item.id)}>{t('reg.dismiss')}</Button>
      </li>
    )
  }
  return <li className="pending">{label} — {t('reg.unsynced')}</li>
}
