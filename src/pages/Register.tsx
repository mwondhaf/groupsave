// The group register: cycle, pot, who owes what, the ledger, and the treasurer's actions (T032, T033).
import { Alert, AlertDescription } from '@/components/ui/alert'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Bars } from '@/components/charts'
import { ChevronRightIcon, EllipsisIcon, ImageIcon, Share2Icon, Undo2Icon, WalletIcon } from 'lucide-react'
import { toast } from 'sonner'
import PeriodFilter from '../components/PeriodFilter'
import { inLedgerKind, inPeriod, LEDGER_KINDS, type LedgerKind, type Period } from '../lib/filters'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { errorText, queueWrite, receiptUrl, useCall, useRegister, type Proposal, type LedgerRow, type Membership, type Register as Reg } from '../api'
import { confirm, dismiss, type Op, type OutboxItem } from '../offline/outbox'
import GroupNav from './GroupNav'
import { payloadOf } from './Votes'
import {
  cyclesWithoutPayoutTo, freeSavings, investedThisCycle, isReversed, METHODS, OFFSET, offsetThisCycle, owes, owesTotal, payoutAllowed, pot, proposalUsed, refundDue, savingsBalance, savingsPool, txnRequired, welfare,
} from '../server/rules'
import { cycleLabel, formatDate, formatDay, formatMoney, t } from '../i18n'
import { cycleStats } from '../lib/stats'
import { initials } from './Member'
import { resizeImage } from '../lib/resizeImage'
import { buildCycleSummary, buildPaymentReminder, shareToWhatsApp } from '../lib/share'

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

export default function Register({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, offlineSince, outbox, error: loadError } = useRegister(groupId)
  const [paying, setPaying] = useState<{ userId: string; refund?: boolean }>() // the payment or refund form that is open
  const [menuFor, setMenuFor] = useState<string>() // the member whose ⋯ menu is open
  const [leaving, setLeaving] = useState<Row | null>(null)
  const [readmitting, setReadmitting] = useState<Row | null>(null)
  const call = useCall(groupId)
  const [error, setError] = useState<string>()
  const [allPayments, setAllPayments] = useState(false)
  const [ledgerPeriod, setLedgerPeriod] = useState<Period>('all')
  const [ledgerMember, setLedgerMember] = useState('all')
  const [ledgerKind, setLedgerKind] = useState<LedgerKind>('all')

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
  const savingsPoolNow = savingsPool(entries)
  const mySavings = savingsBalance(entries, userId)
  const myFreeSavings = freeSavings(entries, reg.loans ?? [], reg.loanSeconders ?? [], userId)

  async function queue(op: Op, args: Record<string, unknown>, photo?: Blob) {
    setError(undefined)
    await queueWrite(groupId, op, args, photo)
  }

  async function submitPayment(e: FormEvent<HTMLFormElement>, m: Row, refund: boolean) {
    e.preventDefault()
    const money = await readMoney(e.currentTarget)
    if (refund) await queue('recordEntry', { type: 'REFUND', userId: m.userId, ...money.args }, money.photo)
    else await queue('recordPayment', { userId: m.userId, ...money.args }, money.photo)
    toast.success(t('toast.paymentQueued'))
    setPaying(undefined)
  }

  async function openReceipt(key: string) {
    try {
      window.open(await receiptUrl(groupId, key), '_blank', 'noopener')
    } catch (err) {
      setError(errorText(err))
    }
  }

  // Ledger grouped by payment: one card per payment (its parts) or per single entry, filtered by period, member and type.
  const ledgerEntries = entries.filter((e) =>
    inPeriod(e.recordedAt, ledgerPeriod) &&
    (ledgerMember === 'all' || e.userId === ledgerMember) &&
    inLedgerKind(e.type, ledgerKind),
  )
  const groups = new Map<string, LedgerRow[]>()
  for (const e of [...ledgerEntries].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))) {
    const k = e.paymentId ?? e.id
    groups.set(k, [...(groups.get(k) ?? []), e])
  }

  const remind = (m: Row) =>
    cycle &&
    shareToWhatsApp(
      buildPaymentReminder({
        group: group.name,
        name: m.displayName,
        amount: formatMoney(m.total),
        deadline: formatDay(cycle.deadline),
        instructions: group.paymentInstructions,
      }),
      m.phone,
    )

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
      }) + (group.paymentInstructions ? `\n\n${t('pay.howTitle')}:\n${group.paymentInstructions}` : ''),
    )

  const latest = stats[stats.length - 1]
  const ledger = [...groups.entries()]
  const shown = allPayments ? ledger : ledger.slice(0, 8)
  const label = 'text-xs tracking-wide text-muted-foreground uppercase'

  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight text-balance">{group.name}</h1>
      {offlineSince && <Alert><AlertDescription>{t('app.offline', { time: formatDate(offlineSince) })}</AlertDescription></Alert>}
      {(error || loadError || call.error) && <Alert variant="destructive"><AlertDescription>{error ?? loadError ?? errorText(call.error)}</AlertDescription></Alert>}

      {!cycle ? (
        group.rotationsCompleted > 0 ? (
          <Alert>
            <AlertDescription className="flex flex-col gap-1">
              {t('reg.roundOver', { n: group.rotationsCompleted })}
              {treasurer && <Link to="/g/$groupId/settings" params={{ groupId }} className="text-primary">{t('reg.startRound')} →</Link>}
            </AlertDescription>
          </Alert>
        ) : (
          <p>{t('reg.noCycle')} <Link to="/g/$groupId/rules" params={{ groupId }}>{t('rules.title')}</Link></p>
        )
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <p className={`min-w-0 pt-1 ${label}`}>{t('reg.cycle', { n: cycle.number, name: name(cycle.recipientUserId), deadline: formatDay(cycle.deadline) })}</p>
                <div className="-mt-2 -mr-2 flex shrink-0 items-center">
                  <HowToPay groupId={groupId} text={group.paymentInstructions} treasurer={treasurer} />
                  <Button variant="ghost" size="icon-lg" className="size-10 shrink-0" onClick={share} aria-label={t('reg.share')} title={t('reg.share')}><Share2Icon /></Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <p className="flex flex-col gap-1"><span className={label}>{t('reg.pot')}</span><strong className="font-serif text-3xl font-normal tabular-nums">{formatMoney(potNow)}</strong></p>
                <p className="flex flex-col gap-1"><span className={label}>{t('reg.welfare')}</span><strong className="font-serif text-3xl font-normal tabular-nums">{formatMoney(welfare(entries))}</strong></p>
              </div>
              {latest && (
                <div className="flex flex-col gap-1.5">
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${latest.dueCount ? (100 * latest.paidCount) / latest.dueCount : 0}%` }} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{t('hist.paidOf', { paid: latest.paidCount, due: latest.dueCount })}</span>
                    <Link to="/g/$groupId/history" params={{ groupId }} className="inline-flex items-center gap-1 tracking-wide text-primary uppercase">
                      {t('hist.open')}<ChevronRightIcon className="size-3.5" />
                    </Link>
                  </div>
                </div>
              )}
              {stats.length > 1 && (
                <Bars
                  data={stats.slice(-12).map((x) => ({ key: x.number, label: cycleLabel(x.startsAt, c.frequency), value: x.collected, current: x.number === cycle.number, detail: t('hist.paidOf', { paid: x.paidCount, due: x.dueCount }) }))}
                  target={latest!.expected}
                  targetLabel={t('hist.target')}
                  format={formatMoney}
                  height={64}
                />
              )}
            </CardContent>
          </Card>
          {meRow && (
            <Standing
              groupId={groupId}
              row={meRow}
              savingsFree={myFreeSavings}
              busy={call.isPending}
              onUseSavings={(amount) => call.mutate(
                { name: 'useSavingsForContribution', args: { groupId, userId, amount } },
                { onSuccess: () => toast.success(t('toast.savingsUsed')) },
              )}
            />
          )}
        </>
      )}

      <Card size="sm">
        <CardContent className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className={label}>{t('nav.savings')}</span>
            <Link to="/g/$groupId/savings" params={{ groupId }} className="inline-flex items-center gap-1 text-xs tracking-wide text-primary uppercase">
              {t('savings.open')}<ChevronRightIcon className="size-3.5" />
            </Link>
          </div>
          <div className="flex justify-between gap-2 text-sm"><span className="text-muted-foreground">{t('savings.pool')}</span><strong className="tabular-nums">{formatMoney(savingsPoolNow)}</strong></div>
          <div className="flex justify-between gap-2 text-sm"><span className="text-muted-foreground">{t('savings.yourSavings')}</span><strong className="tabular-nums">{formatMoney(mySavings)}</strong></div>
          {treasurer && (
            <Button variant="secondary" size="sm" className="self-start" nativeButton={false} render={<Link to="/g/$groupId/savings" params={{ groupId }} search={{ deposit: 1 }} />}>
              {t('savings.recordDeposit')}
            </Button>
          )}
        </CardContent>
      </Card>

      {outbox.length > 0 && (
        <div className="flex flex-col gap-2">
          {outbox.map((i) => <OutboxRow key={i.id} item={i} name={name} />)}
        </div>
      )}

      <section className="flex flex-col gap-2">
        <h2 className={label}>{t('reg.members', { n: rows.length })}</h2>
        <Card className="gap-0 py-0">
          {rows.map((m) => {
            const parts = [
              m.owed.contribution && t('reg.contributionOwed', { amount: formatMoney(m.owed.contribution) }),
              m.owed.levy && t('reg.levyOwed', { amount: formatMoney(m.owed.levy) }),
              m.owed.fines && t('reg.finesOwed', { amount: formatMoney(m.owed.fines) }),
              m.owed.cover && t('reg.coverOwed', { amount: formatMoney(m.owed.cover) }),
            ].filter(Boolean)
            const notes = [
              parts.length > 1 && parts.join(' · '),
              m.refund > 0 && t('reg.refundDue', { amount: formatMoney(m.refund) }),
              m.invested > 0 && t('reg.invested', { amount: formatMoney(m.invested) }),
            ].filter(Boolean)
            const canLeave = !!cycle && (m.status === 'ACTIVE' || m.status === 'WAITING') && m.userId !== userId
            const canReadmit = m.status === 'EXITING' || (m.status === 'EXITED' && m.refund === 0)
            const actions = treasurer && ((!!cycle && m.total > 0) || m.refund > 0 || canLeave || canReadmit)
            return (
              <div key={m.userId} className="flex flex-col gap-2 border-b border-border/60 px-4 py-3 last:border-b-0">
                <div className="flex items-center gap-2">
                  <Link to="/g/$groupId/m/$userId" params={{ groupId, userId: m.userId }} className="group/name flex min-w-0 flex-1 items-center gap-2">
                    <Avatar size="sm"><AvatarFallback className="text-[0.65rem]">{initials(m.displayName)}</AvatarFallback></Avatar>
                    <span className="truncate font-serif text-lg underline-offset-4 group-hover/name:underline">{m.displayName}</span>
                  </Link>
                  <span className="flex shrink-0 items-center gap-1 text-sm tabular-nums">
                    {m.status !== 'ACTIVE' && <Badge variant="outline">{t(`status.${m.status}`)}</Badge>}
                    {m.total === 0 ? (cycle && m.status !== 'EXITED' && m.status !== 'WAITING' ? <Badge variant="secondary">{t('reg.paid')}</Badge> : null) : (
                      <>
                        {m.late && <Badge variant="destructive">{t('reg.late')}</Badge>}
                        <span className="text-destructive">{formatMoney(m.total)}</span>
                      </>
                    )}
                  </span>
                  {actions && (
                    <DropdownMenu open={menuFor === m.userId} onOpenChange={(open) => setMenuFor(open ? m.userId : undefined)}>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-lg" className="-mr-2 size-10" aria-label={t('reg.actionsFor', { name: m.displayName })} />}>
                        <EllipsisIcon />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-auto min-w-44">
                        {cycle && m.total > 0 && <DropdownMenuItem onClick={() => { setMenuFor(undefined); setPaying({ userId: m.userId }) }}>{t('reg.recordPayment')}</DropdownMenuItem>}
                        {cycle && m.total > 0 && <DropdownMenuItem onClick={() => { setMenuFor(undefined); void remind(m) }}>{t('reg.remind')}</DropdownMenuItem>}
                        {cycle && m.total > 0 && m.userId === cycle.recipientUserId && (
                          <DropdownMenuItem onClick={() => { setMenuFor(undefined); void queue('recordPayment', { userId: m.userId, amount: m.total, paymentMethod: OFFSET }) }}>{t('reg.fromPayout')}</DropdownMenuItem>
                        )}
                        {m.refund > 0 && <DropdownMenuItem onClick={() => { setMenuFor(undefined); setPaying({ userId: m.userId, refund: true }) }}>{t('reg.recordRefund')}</DropdownMenuItem>}
                        {canReadmit && <DropdownMenuItem onClick={() => { setMenuFor(undefined); setReadmitting(m) }}>{t('reg.readmit')}</DropdownMenuItem>}
                        {canLeave && (
                          <DropdownMenuItem variant="destructive" onClick={() => { setMenuFor(undefined); setLeaving(m) }}>{t('reg.exit')}</DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
                {notes.length > 0 && <p className="pl-10 text-xs text-muted-foreground">{notes.join(' · ')}</p>}
                {paying?.userId === m.userId && (
                  <form onSubmit={(e) => submitPayment(e, m, !!paying.refund)}>
                    <FieldGroup>
                      {paying.refund && <p className="text-sm">{t('reg.recordRefund')}</p>}
                      <MoneyFields id={m.userId} amount={paying.refund ? m.refund : m.total} initialMethod={paying.refund ? 'CASH' : m.lastPaymentMethod ?? 'CASH'} />
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit">{t('form.save')}</Button>
                        <Button type="button" variant="secondary" onClick={() => setPaying(undefined)}>{t('form.cancel')}</Button>
                      </div>
                    </FieldGroup>
                  </form>
                )}
              </div>
            )
          })}
        </Card>
      </section>

      {treasurer && cycle && (
        <Payout
          groupId={groupId}
          cycle={cycle.number}
          canPayOut={canPayOut}
          potNow={potNow}
          offset={offsetThisCycle(entries, cycle.recipientUserId, cycle.number)}
          recipient={name(cycle.recipientUserId)}
          shortVote={reg.proposals.find((p) => p.kind === 'SHORT_PAYOUT' && p.status !== 'REJECTED' && Number(payloadOf(p).cycle) === cycle.number && !proposalUsed(entries, p.id))}
          onPay={(money, refId) => queue('recordEntry', { type: 'PAYOUT', amount: potNow, ...money.args, ...(refId ? { refId } : {}) }, money.photo)}
        />
      )}

      {entries.length > 0 && (
        <Accordion className="rounded-xl bg-card ring-1 ring-foreground/10">
          <AccordionItem value="payments" className="border-b-0">
            <AccordionTrigger className="px-4 py-3">
              <span className="flex items-center gap-2">
                {t('reg.ledger')}
                <Badge variant="secondary">{ledger.length}</Badge>
              </span>
            </AccordionTrigger>
            <AccordionContent className="px-4">
              <div className="flex flex-col gap-3">
                <PeriodFilter value={ledgerPeriod} onChange={(p) => { setLedgerPeriod(p); setAllPayments(false) }} />
                <div className="flex flex-wrap gap-2">
                  <NativeSelect size="sm" aria-label={t('filter.member')} value={ledgerMember} onChange={(e) => { setLedgerMember(e.target.value); setAllPayments(false) }} className="w-auto">
                    <NativeSelectOption value="all">{t('filter.allMembers')}</NativeSelectOption>
                    {members.map((m) => <NativeSelectOption key={m.userId} value={m.userId}>{m.displayName}</NativeSelectOption>)}
                  </NativeSelect>
                  <NativeSelect size="sm" aria-label={t('filter.type')} value={ledgerKind} onChange={(e) => { setLedgerKind(e.target.value as LedgerKind); setAllPayments(false) }} className="w-auto">
                    {LEDGER_KINDS.map((k) => <NativeSelectOption key={k} value={k}>{t(`filter.kind.${k}`)}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
                {ledger.length === 0 ? (
                  <Empty><EmptyHeader><EmptyDescription>{t('savings.noActivity')}</EmptyDescription></EmptyHeader></Empty>
                ) : (
                  <>
                    <Card className="gap-0 py-0">
                      {shown.map(([k, parts]) => {
                        const first = parts[0]
                        if (!first) return null
                        const reversed = isReversed(entries, first.id)
                        const canReverse = treasurer && !reversed && first.type !== 'REVERSAL' && first.type !== 'PAYOUT'
                        return (
                          <div key={k} className="flex items-start gap-2 border-b border-border/60 px-4 py-3 last:border-b-0">
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span className="flex items-baseline justify-between gap-2">
                                <span className={reversed ? 'truncate text-muted-foreground line-through' : 'truncate'}>{name(first.userId)}</span>
                                <span className={reversed ? 'shrink-0 tabular-nums text-muted-foreground line-through' : 'shrink-0 font-medium tabular-nums'}>{formatMoney(parts.reduce((sum, p) => sum + p.amount, 0))}</span>
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {[
                                  reversed && t('reg.reversed'),
                                  parts.length > 1 ? parts.map((p) => `${t(`type.${p.type}`)} ${formatMoney(p.amount)}`).join(' + ') : t(`type.${first.type}`),
                                  first.paymentMethod && t(`method.${first.paymentMethod}`),
                                  first.transactionId,
                                  formatDate(first.recordedAt),
                                  // ponytail: sync time only when it came in late (offline), else it repeats the recorded time
                                  first.syncedAt && Date.parse(first.syncedAt) - Date.parse(first.recordedAt) > 15 * 60_000 && t('reg.syncedAt', { time: formatDate(first.syncedAt) }),
                                  first.reason,
                                ].filter(Boolean).join(' · ')}
                              </span>
                            </div>
                            <div className="-my-1.5 -mr-2 flex shrink-0">
                              {first.receiptKey && (
                                <Button variant="ghost" size="icon-lg" className="size-10" aria-label={t('reg.receipt')} title={t('reg.receipt')} onClick={() => openReceipt(first.receiptKey!)}><ImageIcon /></Button>
                              )}
                              {canReverse && (
                                <Button variant="ghost" size="icon-lg" className="size-10" aria-label={t('reg.reverse')} title={t('reg.reverse')} onClick={() => {
                                  const reason = prompt(t('reg.reverseReason'))?.trim()
                                  if (reason) { void queue('reverseEntry', { targetId: k, reason }); toast.success(t('toast.saved')) }
                                }}><Undo2Icon /></Button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </Card>
                    {ledger.length > shown.length && (
                      <Button variant="ghost" className="self-center" onClick={() => setAllPayments(true)}>{t('reg.showAll', { n: ledger.length })}</Button>
                    )}
                  </>
                )}
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      <AlertDialog open={!!readmitting} onOpenChange={(open) => { if (!open) setReadmitting(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{readmitting ? t('reg.readmitConfirm', { name: readmitting.displayName }) : ''}</AlertDialogTitle>
            {readmitting && (
              <AlertDialogDescription>
                {t(readmitting.status === 'EXITING' ? 'reg.readmitStays' : 'reg.readmitNextRound', { name: readmitting.displayName })}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('form.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (readmitting) call.mutate({ name: 'readmitMember', args: { groupId, userId: readmitting.userId } }, { onSuccess: () => toast.success(t('toast.saved')) }); setReadmitting(null) }}>{t('reg.readmit')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!leaving} onOpenChange={(open) => { if (!open) setLeaving(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{leaving ? t('reg.exitConfirm', { name: leaving.displayName }) : ''}</AlertDialogTitle>
            {leaving && (
              <AlertDialogDescription>
                {cycles.some((x) => x.rotation === group.rotation && x.status === 'COMPLETE' && x.recipientUserId === leaving.userId)
                  ? t('reg.exitCollected', { name: leaving.displayName })
                  : t('reg.exitNotCollected', { name: leaving.displayName })}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('form.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (leaving) { void queue('exitMember', { userId: leaving.userId }); toast.success(t('toast.saved')) } setLeaving(null) }}>{t('form.yes')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  )
}

/** Amount (when it isn't fixed), method, transaction ID and an optional photo: payments in and money out. */
function MoneyFields({ id, amount, initialMethod = 'CASH' }: { id: string; amount?: number; initialMethod?: string }) {
  const [method, setMethod] = useState(initialMethod)
  return (
    <>
      {amount != null && (
        <Field>
          <FieldLabel htmlFor={`amount-${id}`}>{t('pay.amount')}</FieldLabel>
          <Input id={`amount-${id}`} name="amount" type="number" min={1} max={amount} step={1} defaultValue={String(amount)} required inputMode="numeric" />
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`method-${id}`}>{t('pay.method')}</FieldLabel>
        <NativeSelect id={`method-${id}`} name="method" className="w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
          {METHODS.map((x) => <NativeSelectOption key={x} value={x}>{t(`method.${x}`)}</NativeSelectOption>)}
        </NativeSelect>
      </Field>
      {method !== 'CASH' && (
        <Field>
          <FieldLabel htmlFor={`txn-${id}`}>{t('pay.txn')}</FieldLabel>
          <Input id={`txn-${id}`} name="txn" required={txnRequired(method)} autoCapitalize="characters" maxLength={40} />
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`photo-${id}`}>{t('pay.photo')}</FieldLabel>
        <Input id={`photo-${id}`} name="photo" type="file" accept="image/*" capture="environment" />
      </Field>
    </>
  )
}

async function readMoney(form: HTMLFormElement) {
  const f = new FormData(form)
  const file = f.get('photo')
  return {
    args: {
      ...(f.has('amount') ? { amount: Number(f.get('amount')) } : {}),
      paymentMethod: String(f.get('method')),
      transactionId: String(f.get('txn') ?? '').trim() || undefined,
    },
    photo: file instanceof File && file.size ? await resizeImage(file) : undefined,
  }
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

/** The signed-in member's own line, first thing on the register; they can move their own savings to their contribution. */
function Standing({ groupId, row, savingsFree, busy, onUseSavings }: {
  groupId: string; row: Row; savingsFree: number; busy: boolean; onUseSavings: (amount: number) => void
}) {
  const paid = row.total === 0
  const canUse = row.owed.contribution > 0 && savingsFree > 0
  const amount = Math.min(row.owed.contribution, savingsFree)
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3">
        <Link to="/g/$groupId/m/$userId" params={{ groupId, userId: row.userId }} className="group/me flex items-center justify-between gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex min-w-0 flex-col">
            <span className="text-xs tracking-wide text-muted-foreground uppercase">{t('me.standing')}</span>
            <span className={paid ? 'font-serif text-xl' : 'font-serif text-xl text-destructive'}>
              {paid ? t('reg.paidInFull') : `${t('reg.owes')} ${formatMoney(row.total)}`}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs tracking-wide text-primary uppercase">{t('me.view')}<ChevronRightIcon className="size-3.5" /></span>
        </Link>
        {canUse && (
          <Button variant="secondary" size="sm" className="self-start" disabled={busy || !navigator.onLine} onClick={() => onUseSavings(amount)}>
            {t('reg.useSavings', { amount: formatMoney(amount) })}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

/** How to pay the group, as the treasurer wrote it, opened from the cycle card in a sheet. */
function HowToPay({ groupId, text, treasurer }: { groupId: string; text: string | null; treasurer: boolean }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  if (!text) {
    return treasurer ? (
      <Link to="/g/$groupId/settings" params={{ groupId }} aria-label={t('pay.howAdd')} title={t('pay.howAdd')} className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground">
        <WalletIcon className="size-5" />
      </Link>
    ) : null
  }
  return (
    <>
      <Button variant="ghost" size="icon-lg" className="size-10 shrink-0" onClick={() => setOpen(true)} aria-label={t('pay.howTitle')} title={t('pay.howTitle')}>
        <WalletIcon />
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="mx-auto max-h-[85dvh] w-full max-w-[640px] overflow-y-auto rounded-t-2xl">
          <SheetHeader className="px-4 pt-4">
            <SheetTitle className="font-serif text-2xl font-normal">{t('pay.howTitle')}</SheetTitle>
            <SheetDescription>{t('pay.howSheetHint')}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-3 px-4 pb-4">
            <p className="whitespace-pre-line text-sm">{text}</p>
            {navigator.clipboard && (
              <Button variant="secondary" size="sm" className="self-start" onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); toast.success(t('rules.copied')) })}>
                {copied ? t('rules.copied') : t('rules.copy')}
              </Button>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

/** The treasurer's payout button. Short of money: ask the members, then pay out what was collected. */
function Payout({ groupId, cycle, canPayOut, potNow, offset, recipient, shortVote, onPay }: {
  groupId: string; cycle: number; canPayOut: boolean; potNow: number; offset: number; recipient: string; shortVote?: Proposal
  onPay: (money: Awaited<ReturnType<typeof readMoney>>, refId?: string) => Promise<void>
}) {
  const ask = useCall(groupId)
  const cash = Math.max(potNow - offset, 0)
  const note = offset > 0 && <p className="text-xs text-muted-foreground">{t('reg.cashNote', { cash: formatMoney(cash), name: recipient, offset: formatMoney(offset) })}</p>
  if (canPayOut || shortVote?.status === 'PASSED') {
    return (
      <Card>
        <CardContent>
          <form onSubmit={async (e) => { e.preventDefault(); await onPay(await readMoney(e.currentTarget), canPayOut ? undefined : shortVote!.id); toast.success(t('toast.paymentQueued')) }}>
            <FieldGroup>
              <p className="font-serif text-xl">{t('reg.payoutTo', { name: recipient })}</p>
              <MoneyFields id="payout" />
              <Button type="submit" size="lg" className="min-h-11" disabled={potNow === 0}>
                {t(canPayOut ? 'reg.recordPayout' : 'reg.recordShortPayout', { amount: formatMoney(potNow) })}
              </Button>
              {!canPayOut && <p className="text-xs text-muted-foreground">{t('reg.shortApproved')}</p>}
              {note}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    )
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-muted/60 p-4 text-sm">
      <p>{t('error.PAYOUT_BLOCKED')}</p>
      {shortVote ? (
        <p className="text-muted-foreground">
          {t('reg.shortVoting')} <Link to="/g/$groupId/votes" params={{ groupId }} className="text-primary">{t('nav.votes')} →</Link>
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">{t('reg.shortHint', { amount: formatMoney(potNow) })}</p>
          {ask.error && <p className="text-destructive">{errorText(ask.error)}</p>}
          <Button variant="secondary" className="self-start" disabled={ask.isPending || potNow === 0 || !navigator.onLine} onClick={() => {
            const reason = prompt(t('reg.shortReason'))?.trim()
            if (reason) ask.mutate({ name: 'propose', args: { groupId, kind: 'SHORT_PAYOUT', payload: JSON.stringify({ cycle, reason }) } })
          }}>{t('reg.shortAsk')}</Button>
        </>
      )}
    </div>
  )
}
