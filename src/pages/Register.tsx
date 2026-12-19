// The group register: cycle, pot, who owes what, the ledger, and the treasurer's actions (T032, T033).
import { Alert, AlertDescription } from '@/components/ui/alert'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Bars } from '@/components/charts'
import { ChevronRightIcon, DownloadIcon, PrinterIcon, Share2Icon } from 'lucide-react'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { errorText, queueWrite, receiptUrl, useRegister, type LedgerRow, type Membership, type Register as Reg } from '../api'
import { confirm, dismiss, type Op, type OutboxItem } from '../offline/outbox'
import GroupNav from './GroupNav'
import {
  cyclesWithoutPayoutTo, investedThisCycle, isReversed, METHODS, owes, owesTotal, payoutAllowed, pot, refundDue, txnRequired, welfare,
} from '../server/rules'
import { cycleLabel, formatDate, formatDay, formatMonth, formatMoney, t } from '../i18n'
import { cycleStats, memberTotals } from '../lib/stats'
import { initials } from './Member'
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
  const [leaving, setLeaving] = useState<Row | null>(null)
  const [error, setError] = useState<string>()

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, constitution: c, members, cycles, entries } = reg
  const name = (id?: string | null) => (id === 'system' ? 'GroupSave' : members.find((m) => m.userId === id)?.displayName ?? '?')
  const me = members.find((m) => m.userId === userId)
  const treasurer = me?.role === 'TREASURER'
  const cycle = cycles.find((x) => x.number === group.currentCycle)
  const rows = memberRows(reg)
  const meRow = rows.find((r) => r.userId === userId)
  const stats = cycleStats(cycles, members, entries, c.contributionAmount)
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
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-4xl tracking-tight text-balance">{group.name}</h1>
      {offlineSince && <Alert><AlertDescription>{t('app.offline', { time: formatDate(offlineSince) })}</AlertDescription></Alert>}
      {(error || loadError) && <Alert variant="destructive"><AlertDescription>{error ?? loadError}</AlertDescription></Alert>}

      {!cycle ? (
        <p>{t('reg.noCycle')} <Link to="/g/$groupId/rules" params={{ groupId }}>{t('rules.title')}</Link></p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 text-xs tracking-wide text-muted-foreground uppercase">{t('reg.cycle', { n: cycle.number, name: name(cycle.recipientUserId), deadline: formatDay(cycle.deadline) })}</p>
            <div className="noprint flex shrink-0 gap-1">
              {([[share, Share2Icon, 'reg.share'], [() => exportCsv(reg, name), DownloadIcon, 'reg.export'], [() => window.print(), PrinterIcon, 'reg.print']] as const).map(([go, Icon, label]) => (
                <Button key={label} variant="ghost" size="icon-lg" className="size-10" onClick={go} aria-label={t(label)} title={t(label)}><Icon /></Button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Card><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('reg.pot')}</span><strong className="font-serif text-3xl">{formatMoney(potNow)}</strong></CardContent></Card>
            <Card><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('reg.welfare')}</span><strong className="font-serif text-3xl">{formatMoney(welfare(entries))}</strong></CardContent></Card>
          </div>
          {meRow && <Standing groupId={groupId} row={meRow} saved={memberTotals(entries, meRow.userId).saved} />}
          {stats.length > 0 && (
            <Card>
              <CardHeader>
                <CardDescription className="text-xs tracking-wide uppercase">{t('hist.collected')}</CardDescription>
                <CardTitle className="text-sm font-normal text-muted-foreground">{t('hist.paidOf', { paid: stats[stats.length - 1]!.paidCount, due: stats[stats.length - 1]!.dueCount })} · {formatMonth(cycle.startsAt)}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Bars
                  data={stats.slice(-12).map((s) => ({ key: s.number, label: cycleLabel(s.startsAt, c.frequency), value: s.collected, current: s.number === cycle.number, detail: t('hist.paidOf', { paid: s.paidCount, due: s.dueCount }) }))}
                  target={stats[stats.length - 1]!.expected}
                  targetLabel={t('hist.target')}
                  format={formatMoney}
                  height={88}
                />
                <Link to="/g/$groupId/history" params={{ groupId }} className="inline-flex items-center gap-1 self-end text-xs tracking-wide text-primary uppercase">
                  {t('hist.open')}<ChevronRightIcon className="size-3.5" />
                </Link>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {outbox.length > 0 && (
        <div className="flex flex-col gap-2">
          {outbox.map((i) => <OutboxRow key={i.id} item={i} name={name} />)}
        </div>
      )}

      <div className="flex flex-col gap-2">
        {rows.map((m) => (
          <Card key={m.userId}>
            <CardContent className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Link to="/g/$groupId/m/$userId" params={{ groupId, userId: m.userId }} className="group/name flex min-w-0 items-center gap-2">
                <Avatar size="sm"><AvatarFallback className="text-[0.65rem]">{initials(m.displayName)}</AvatarFallback></Avatar>
                <strong className="truncate font-serif text-lg underline-offset-4 group-hover/name:underline">{m.displayName}</strong>
              </Link>
              <span className="flex flex-wrap items-center justify-end gap-1 text-sm">
                {m.status !== 'ACTIVE' && <Badge variant="outline">{t(`status.${m.status}`)}</Badge>}
                {m.total === 0 ? (cycle && m.status !== 'EXITED' && m.status !== 'WAITING' ? <Badge>{t('reg.paidInFull')}</Badge> : '') : (
                  <>
                    {m.late && <Badge variant="destructive">{t('reg.late')}</Badge>}
                    {t('reg.owes')} {formatMoney(m.total)}
                  </>
                )}
              </span>
            </div>
            {m.total > 0 && (
              <p className="text-xs tracking-wide text-muted-foreground uppercase">
                {[
                  m.owed.contribution && t('reg.contributionOwed', { amount: formatMoney(m.owed.contribution) }),
                  m.owed.levy && t('reg.levyOwed', { amount: formatMoney(m.owed.levy) }),
                  m.owed.fines && t('reg.finesOwed', { amount: formatMoney(m.owed.fines) }),
                  m.owed.cover && t('reg.coverOwed', { amount: formatMoney(m.owed.cover) }),
                ].filter(Boolean).join(' · ')}
              </p>
            )}
            {(m.refund > 0 || m.invested > 0) && (
              <p className="text-xs text-muted-foreground">
                {m.refund > 0 && t('reg.refundDue', { amount: formatMoney(m.refund) })}
                {m.invested > 0 && ` · ${t('reg.invested', { amount: formatMoney(m.invested) })}`}
              </p>
            )}
            {treasurer && cycle && (
              <div className="noprint flex flex-wrap gap-2">
                {m.total > 0 && paying !== m.userId && <Button onClick={() => setPaying(m.userId)}>{t('reg.recordPayment')}</Button>}
                {m.refund > 0 && (
                  <Button variant="secondary" onClick={() => {
                    const amount = Number(prompt(t('pay.amount'), String(m.refund)))
                    if (amount > 0) void queue('recordEntry', { type: 'REFUND', userId: m.userId, amount, paymentMethod: 'CASH' })
                  }}>{t('reg.recordRefund')}</Button>
                )}
                {(m.status === 'ACTIVE' || m.status === 'WAITING') && m.userId !== userId && (
                  <Button variant="secondary" onClick={() => setLeaving(m)}>{t('reg.exit')}</Button>
                )}
              </div>
            )}
            {paying === m.userId && (
              <form onSubmit={(e) => submitPayment(e, m)}>
                <FieldGroup>
                  <PaymentFields m={m} />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit">{t('form.save')}</Button>
                    <Button type="button" variant="secondary" onClick={() => setPaying(undefined)}>{t('form.cancel')}</Button>
                  </div>
                </FieldGroup>
              </form>
            )}
            </CardContent>
          </Card>
        ))}
      </div>

      {treasurer && cycle && (
        <Button
          disabled={!canPayOut || potNow === 0}
          title={canPayOut ? undefined : t('error.PAYOUT_BLOCKED')}
          onClick={() => queue('recordEntry', { type: 'PAYOUT', amount: potNow, paymentMethod: 'CASH' })}
        >
          {t('reg.recordPayout', { amount: formatMoney(potNow) })}
        </Button>
      )}
      {treasurer && cycle && !canPayOut && <p className="text-sm text-muted-foreground">{t('error.PAYOUT_BLOCKED')}</p>}

      <h2 className="font-serif text-2xl">{t('reg.ledger')}</h2>
      <div className="flex flex-col gap-2">
        {[...groups.entries()].map(([k, parts]) => {
          const first = parts[0]
          if (!first) return null
          const reversed = isReversed(entries, first.id)
          return (
            <Card key={k}>
              <CardContent className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className={reversed ? 'text-muted-foreground line-through' : undefined}>{name(first.userId)} · {parts.map((p) => `${t(`type.${p.type}`)} ${formatMoney(p.amount)}`).join(' + ')}</span>
                {reversed && <Badge variant="outline">{t('reg.reversed')}</Badge>}
              </div>
              <p className="text-xs tracking-wide text-muted-foreground uppercase">
                {first.paymentMethod && `${t(`method.${first.paymentMethod}`)} `}
                {first.transactionId && `· ${first.transactionId} `}
                · {t('reg.recordedSynced', { recorded: formatDate(first.recordedAt), synced: first.syncedAt ? formatDate(first.syncedAt) : '—' })}
                {first.reason && ` · ${first.reason}`}
              </p>
              <div className="noprint flex flex-wrap gap-2">
                {first.receiptKey && <Button variant="ghost" onClick={() => openReceipt(first.receiptKey!)}>{t('reg.receipt')}</Button>}
                {treasurer && !reversed && first.type !== 'REVERSAL' && first.type !== 'PAYOUT' && (
                  <Button variant="ghost" onClick={() => {
                    const reason = prompt(t('reg.reverseReason'))?.trim()
                    if (reason) void queue('reverseEntry', { targetId: k, reason })
                  }}>{t('reg.reverse')}</Button>
                )}
              </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
      <AlertDialog open={!!leaving} onOpenChange={(open) => { if (!open) setLeaving(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{leaving ? t('reg.exitConfirm', { name: leaving.displayName }) : ''}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('form.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (leaving) void queue('exitMember', { userId: leaving.userId }); setLeaving(null) }}>{t('form.yes')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  )
}

function PaymentFields({ m }: { m: Row }) {
  const [method, setMethod] = useState(m.lastPaymentMethod ?? 'CASH')
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`amount-${m.userId}`}>{t('pay.amount')}</FieldLabel>
        <Input id={`amount-${m.userId}`} name="amount" type="number" min={1} max={m.total} step={1} defaultValue={String(m.total)} required inputMode="numeric" />
      </Field>
      <Field>
        <FieldLabel htmlFor={`method-${m.userId}`}>{t('pay.method')}</FieldLabel>
        <NativeSelect id={`method-${m.userId}`} name="method" className="w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
          {METHODS.map((x) => <NativeSelectOption key={x} value={x}>{t(`method.${x}`)}</NativeSelectOption>)}
        </NativeSelect>
      </Field>
      {method !== 'CASH' && (
        <Field>
          <FieldLabel htmlFor={`txn-${m.userId}`}>{t('pay.txn')}</FieldLabel>
          <Input id={`txn-${m.userId}`} name="txn" required={txnRequired(method)} autoCapitalize="characters" maxLength={40} />
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`photo-${m.userId}`}>{t('pay.photo')}</FieldLabel>
        <Input id={`photo-${m.userId}`} name="photo" type="file" accept="image/*" capture="environment" />
      </Field>
    </>
  )
}

function OutboxRow({ item, name }: { item: OutboxItem; name: (id?: string | null) => string }) {
  const a = item.args as { userId?: string; amount?: number; type?: string }
  const label = `${name(a.userId)} ${a.amount ? formatMoney(a.amount) : ''} ${a.type ? t(`type.${a.type}`) : ''}`
  if (item.status === 'REJECTED') {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-col gap-2">
          {label} — {t('reg.rejected', { reason: t(`error.${item.error}`, { detail: '' }) })}
          <span className="flex flex-wrap gap-2">
            {item.error === 'POSSIBLE_DUPLICATE' && <Button onClick={() => confirm(item.id)}>{t('reg.saveAnyway')}</Button>}
            <Button variant="secondary" onClick={() => dismiss(item.id)}>{t('reg.dismiss')}</Button>
          </span>
        </AlertDescription>
      </Alert>
    )
  }
  if (item.status === 'SENT_NO_PHOTO') {
    return (
      <Alert>
        <AlertDescription className="flex flex-col gap-2">
          {label} — {t('reg.noPhoto')} <Button variant="secondary" onClick={() => dismiss(item.id)}>{t('reg.dismiss')}</Button>
        </AlertDescription>
      </Alert>
    )
  }
  return <Alert><AlertDescription>{label} — {t('reg.unsynced')}</AlertDescription></Alert>
}

/** The signed-in member's own line, first thing on the register. */
function Standing({ groupId, row, saved }: { groupId: string; row: Row; saved: number }) {
  const paid = row.total === 0
  return (
    <Link to="/g/$groupId/m/$userId" params={{ groupId, userId: row.userId }} className="group/me rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="transition-colors group-hover/me:bg-accent">
        <CardContent className="flex items-center justify-between gap-3">
          <span className="flex flex-col gap-1">
            <span className="text-xs tracking-wide text-muted-foreground uppercase">{t('me.standing')}</span>
            <span className={paid ? 'font-serif text-2xl' : 'font-serif text-2xl text-destructive'}>
              {paid ? t('reg.paidInFull') : `${t('reg.owes')} ${formatMoney(row.total)}`}
            </span>
            <span className="text-xs text-muted-foreground">{t('me.saved')}: {formatMoney(saved)}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs tracking-wide text-primary uppercase">{t('me.view')}<ChevronRightIcon className="size-3.5" /></span>
        </CardContent>
      </Card>
    </Link>
  )
}
