// Savings deposits and loans from the savings pool: deposits earn interest shares, loans need a float and seconders.
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Checkbox } from '@/components/ui/checkbox'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { errorText, queueWrite, useCall, useRegister, type Loan } from '../api'
import { formatDate, formatDay, formatMoney, t } from '../i18n'
import { resizeImage } from '../lib/resizeImage'
import PeriodFilter from '../components/PeriodFilter'
import { ACTIVITY_KINDS, inActivityKind, inPeriod, type ActivityKind, type Period } from '../lib/filters'
import {
  freeSavings, interestEarned, loanFloat, loanInterestTotal, loanOverdue, loanSecondersNeeded, loanTotals,
  METHODS, savingsBalance, savingsPool, txnRequired,
} from '../server/rules'
import GroupNav from './GroupNav'

const rateText = (bp: number) => `${(bp / 100).toLocaleString('en-UG', { maximumFractionDigits: 2 })}%`

export default function Savings({ groupId, userId, openDeposit = false }: { groupId: string; userId: string; openDeposit?: boolean }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)
  const [tab, setTab] = useState<'savings' | 'loans'>('savings')
  const [openForm, setOpenForm] = useState<string | undefined>(openDeposit ? 'deposit' : undefined)
  const [method, setMethod] = useState('CASH')
  const [borrowerId, setBorrowerId] = useState(userId)
  const [amount, setAmount] = useState('')
  const [term, setTerm] = useState('6')
  const [rate, setRate] = useState('5')
  const [interestOnly, setInterestOnly] = useState(false)
  const [pledges, setPledges] = useState<Record<string, string>>({})
  const [payInterestOnly, setPayInterestOnly] = useState(true)
  const [activityPeriod, setActivityPeriod] = useState<Period>('all')
  const [activityKind, setActivityKind] = useState<ActivityKind>('all')
  const [sharesPeriod, setSharesPeriod] = useState<Period>('all')
  const [error, setError] = useState<string>()

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, members, entries } = reg
  const loans = reg.loans ?? []
  const loanSeconders = reg.loanSeconders ?? []
  const me = members.find((m) => m.userId === userId)
  const treasurer = me?.role === 'TREASURER' && me.status !== 'EXITED'
  const activeMembers = members.filter((m) => m.status === 'ACTIVE')
  const name = (id?: string | null) => members.find((m) => m.userId === id)?.displayName ?? '?'
  const pool = savingsPool(entries)
  const activeLoans = loans.filter((l) => l.status === 'ACTIVE')
  const outstandingTotal = activeLoans.reduce((s, l) => s + loanTotals(l, entries).outstanding, 0)
  const myBalance = savingsBalance(entries, userId)
  const myFree = freeSavings(entries, loans, loanSeconders, userId)
  const activity = [...entries]
    .filter((e) => inPeriod(e.recordedAt, activityPeriod) && inActivityKind(e.type, activityKind))
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, 50)
  const myInterest = interestEarned(entries, userId)
  const myInterestYear = interestEarned(entries.filter((e) => inPeriod(e.recordedAt, '1y')), userId)
  const sharesEntries = entries.filter((e) => e.type === 'SAVINGS_INTEREST' && inPeriod(e.recordedAt, sharesPeriod))
  const sharesByMember = members
    .map((m) => ({ userId: m.userId, name: m.displayName, amount: interestEarned(sharesEntries, m.userId) }))
    .filter((x) => x.amount > 0)
    .sort((a, b) => b.amount - a.amount)
  const sharesTotal = sharesByMember.reduce((sum, x) => sum + x.amount, 0)
  const secondersOf = (loanId: string) => loanSeconders.filter((s) => s.loanId === loanId)
  const pending = loans.filter((l) => l.status === 'PENDING' || l.status === 'APPROVED')
  const past = loans.filter((l) => l.status === 'CLOSED' || l.status === 'DEFAULTED' || l.status === 'REJECTED')

  const requestAmount = Number(amount) || 0
  const requestTerm = Number(term) || 0
  const requestBp = Math.round((Number(rate) || 0) * 100)
  const requestInterest = loanInterestTotal(requestAmount, requestBp, requestTerm)

  async function recordSavings(e: FormEvent<HTMLFormElement>, type: 'SAVINGS_DEPOSIT' | 'SAVINGS_WITHDRAWAL') {
    e.preventDefault()
    setError(undefined)
    const f = new FormData(e.currentTarget)
    const file = f.get('photo')
    const photo = file instanceof File && file.size ? await resizeImage(file) : undefined
    await queueWrite(groupId, 'recordSavings', {
      type,
      userId: String(f.get('userId') ?? ''),
      amount: Number(f.get('amount')),
      paymentMethod: String(f.get('method') ?? 'CASH'),
      transactionId: String(f.get('txn') ?? '').trim() || undefined,
    }, photo)
    toast.success(t('toast.paymentQueued'))
    setOpenForm(undefined)
  }

  async function recordLoanMoney(e: FormEvent<HTMLFormElement>, op: 'disburseLoan' | 'recordLoanPayment', loanId: string, interestOnlyPayment = false) {
    e.preventDefault()
    setError(undefined)
    const f = new FormData(e.currentTarget)
    const file = f.get('photo')
    const photo = file instanceof File && file.size ? await resizeImage(file) : undefined
    const money = {
      paymentMethod: String(f.get('method') ?? 'CASH'),
      transactionId: String(f.get('txn') ?? '').trim() || undefined,
    }
    if (op === 'disburseLoan') await queueWrite(groupId, 'disburseLoan', { loanId, ...money }, photo)
    else await queueWrite(groupId, 'recordLoanPayment', { loanId, amount: Number(f.get('amount')), interestOnly: interestOnlyPayment, ...money }, photo)
    toast.success(t('toast.paymentQueued'))
    setOpenForm(undefined)
  }

  async function markDefault(loan: Loan) {
    if (!confirm(t('loan.defaultConfirm'))) return
    setError(undefined)
    await queueWrite(groupId, 'defaultLoan', { loanId: loan.id })
    toast.success(t('toast.defaultMarked'))
  }

  function submitRequest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(undefined)
    const chosen = Object.entries(pledges)
      .filter(([id, v]) => id !== borrowerId && v.trim() !== '')
      .map(([id, v]) => ({ userId: id, amount: Number(v) }))
    action.mutate(
      {
        name: 'requestLoan',
        args: {
          groupId,
          borrowerId,
          amount: requestAmount,
          termMonths: requestTerm,
          interestRateBp: requestBp,
          interestOnly,
          seconders: chosen,
        },
      },
      { onSuccess: () => { setAmount(''); setPledges({}); setInterestOnly(false); toast.success(t('toast.loanRequested')) } },
    )
  }

  function answer(loanId: string, seconderId: string | undefined, approve: boolean) {
    setError(undefined)
    action.mutate(
      { name: 'answerLoanSeconder', args: { groupId, loanId, ...(seconderId ? { userId: seconderId } : {}), approve } },
      { onSuccess: () => toast.success(t(approve ? 'toast.loanSeconded' : 'toast.loanDeclined')) },
    )
  }

  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight">{t('nav.savings')}</h1>
      {(error || loadError || action.error) && <Alert variant="destructive"><AlertDescription>{error ?? loadError ?? errorText(action.error)}</AlertDescription></Alert>}

      <div className="grid grid-cols-2 gap-2">
        <Card size="sm"><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('savings.pool')}</span><strong className="font-serif text-2xl tabular-nums">{formatMoney(pool)}</strong></CardContent></Card>
        <Card size="sm"><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('savings.outstanding')}</span><strong className="font-serif text-2xl tabular-nums">{formatMoney(outstandingTotal)}</strong></CardContent></Card>
        <Card size="sm"><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('savings.yourSavings')}</span><strong className="font-serif text-2xl tabular-nums">{formatMoney(myBalance)}</strong></CardContent></Card>
        <Card size="sm"><CardContent className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('savings.available')}</span><strong className="font-serif text-2xl tabular-nums">{formatMoney(myFree)}</strong></CardContent></Card>
      </div>
      <Card size="sm">
        <CardContent className="flex items-center justify-between gap-3">
          <span className="flex flex-col gap-1">
            <span className="text-xs tracking-wide text-muted-foreground uppercase">{t('savings.interestEarned')}</span>
            <strong className="font-serif text-2xl tabular-nums">{formatMoney(myInterest)}</strong>
          </span>
          <span className="text-right text-xs text-muted-foreground">{t('savings.interestYear', { amount: formatMoney(myInterestYear) })}</span>
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'savings' | 'loans')}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="savings">{t('nav.savingsShort')}</TabsTrigger>
          <TabsTrigger value="loans">{t('loan.tab')}</TabsTrigger>
        </TabsList>
        <TabsContent value="savings" className="flex flex-col gap-4 pt-2">
      {treasurer && (
        <div className="flex flex-wrap gap-2">
          <Button variant={openForm === 'deposit' ? 'default' : 'secondary'} onClick={() => { setOpenForm(openForm === 'deposit' ? undefined : 'deposit'); setMethod('CASH') }}>{t('savings.recordDeposit')}</Button>
          <Button variant={openForm === 'withdraw' ? 'default' : 'secondary'} onClick={() => { setOpenForm(openForm === 'withdraw' ? undefined : 'withdraw'); setMethod('CASH') }}>{t('savings.recordWithdrawal')}</Button>
        </div>
      )}

      {(openForm === 'deposit' || openForm === 'withdraw') && (
        <Card>
          <CardHeader>
            <CardTitle className="font-serif text-xl font-normal">{openForm === 'deposit' ? t('savings.recordDeposit') : t('savings.recordWithdrawal')}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void recordSavings(e, openForm === 'deposit' ? 'SAVINGS_DEPOSIT' : 'SAVINGS_WITHDRAWAL')}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="savings-member">{t('savings.member')}</FieldLabel>
                  <NativeSelect id="savings-member" name="userId" required className="w-full" defaultValue={userId}>
                    {members.filter((m) => openForm === 'withdraw' || m.status !== 'EXITED').map((m) => (
                      <NativeSelectOption key={m.userId} value={m.userId}>{m.displayName}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor="savings-amount">{t('pay.amount', { currency: group.currency })}</FieldLabel>
                  <Input id="savings-amount" name="amount" type="number" min={1} step={1} required inputMode="numeric" />
                </Field>
                <MoneyFields id="savings" method={method} setMethod={setMethod} />
                <Button type="submit" size="lg" className="min-h-11">{t('form.save')}</Button>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      )}

      <Accordion className="rounded-xl bg-card ring-1 ring-foreground/10">
        <AccordionItem value="activity" className="border-b-0">
          <AccordionTrigger className="px-4 py-3">{t('savings.activity')}</AccordionTrigger>
          <AccordionContent className="px-4">
            <div className="flex flex-col gap-3">
              <PeriodFilter value={activityPeriod} onChange={setActivityPeriod} />
              <NativeSelect size="sm" aria-label={t('filter.type')} value={activityKind} onChange={(e) => setActivityKind(e.target.value as ActivityKind)} className="w-auto self-start">
                <NativeSelectOption value="all">{t('filter.kind.all')}</NativeSelectOption>
                {ACTIVITY_KINDS.filter((k) => k !== 'all').map((k) => <NativeSelectOption key={k} value={k}>{t(`filter.activity.${k}`)}</NativeSelectOption>)}
              </NativeSelect>
              {activity.length === 0 ? (
                <Empty><EmptyHeader><EmptyDescription>{t('savings.noActivity')}</EmptyDescription></EmptyHeader></Empty>
              ) : (
                <Card className="gap-0 py-0">
                  {activity.map((e) => {
                    const out = e.type === 'SAVINGS_WITHDRAWAL' || e.type === 'SAVINGS_SEIZED' || e.type === 'SAVINGS_TO_CONTRIBUTION' || e.type === 'LOAN_DISBURSED'
                    return (
                      <div key={e.id} className="flex items-start justify-between gap-2 border-b border-border/60 px-4 py-3 last:border-b-0">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate font-serif">{t(`type.${e.type}`)}{e.userId ? ` · ${name(e.userId)}` : ''}</span>
                          <span className="text-xs text-muted-foreground">
                            {[formatDate(e.recordedAt), e.paymentMethod && t(`method.${e.paymentMethod}`), e.transactionId, e.reason].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                        <strong className={out ? 'shrink-0 tabular-nums text-destructive' : 'shrink-0 tabular-nums'}>{out ? '−' : '+'}{formatMoney(e.amount)}</strong>
                      </div>
                    )
                  })}
                </Card>
              )}
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      <Accordion className="rounded-xl bg-card ring-1 ring-foreground/10">
        <AccordionItem value="interest-shares" className="border-b-0">
          <AccordionTrigger className="px-4 py-3">{t('savings.interestShares')}</AccordionTrigger>
          <AccordionContent className="px-4">
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted-foreground">{t('savings.interestSharesHint')}</p>
              <PeriodFilter value={sharesPeriod} onChange={setSharesPeriod} />
              {sharesByMember.length === 0 ? (
                <Empty><EmptyHeader><EmptyDescription>{t('savings.noInterest')}</EmptyDescription></EmptyHeader></Empty>
              ) : (
                <Card className="gap-0 py-0">
                  {sharesByMember.map((x) => (
                    <div key={x.userId} className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3 last:border-b-0">
                      <span className="truncate font-serif">{x.name}</span>
                      <span className="text-right tabular-nums">
                        <strong>{formatMoney(x.amount)}</strong>
                        <span className="block text-xs text-muted-foreground">{Math.round((100 * x.amount) / sharesTotal)}%</span>
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-2 bg-muted/50 px-4 py-3 font-medium">
                    <span>{t('savings.interestTotal')}</span>
                    <strong className="tabular-nums">{formatMoney(sharesTotal)}</strong>
                  </div>
                </Card>
              )}
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
        </TabsContent>
        <TabsContent value="loans" className="flex flex-col gap-4 pt-2">
      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('loan.request')}</CardTitle>
          <CardDescription>{t('loan.requestHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submitRequest}>
            <FieldGroup>
              {treasurer ? (
                <Field>
                  <FieldLabel htmlFor="loan-borrower">{t('loan.borrower')}</FieldLabel>
                  <NativeSelect id="loan-borrower" className="w-full" value={borrowerId} onChange={(e) => setBorrowerId(e.target.value)}>
                    {activeMembers.map((m) => <NativeSelectOption key={m.userId} value={m.userId}>{m.displayName}</NativeSelectOption>)}
                  </NativeSelect>
                </Field>
              ) : (
                <p className="text-sm text-muted-foreground">{t('loan.borrowerIs', { name: name(userId) })}</p>
              )}
              <Field>
                <FieldLabel htmlFor="loan-amount">{t('loan.amount', { currency: group.currency })}</FieldLabel>
                <Input id="loan-amount" type="number" min={1} step={1} required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field>
                  <FieldLabel htmlFor="loan-term">{t('loan.term')}</FieldLabel>
                  <Input id="loan-term" type="number" min={1} max={60} step={1} required value={term} onChange={(e) => setTerm(e.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="loan-rate">{t('loan.rate')}</FieldLabel>
                  <Input id="loan-rate" type="number" min={0} max={100} step="0.1" required value={rate} onChange={(e) => setRate(e.target.value)} />
                </Field>
              </div>
              <Field orientation="horizontal">
                <Checkbox checked={interestOnly} onCheckedChange={(checked) => setInterestOnly(checked === true)} aria-label={t('loan.interestOnly')} />
                <FieldLabel>{t('loan.interestOnly')}</FieldLabel>
              </Field>
              {requestAmount > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('loan.terms', { interest: formatMoney(requestInterest), float: formatMoney(loanFloat(requestAmount)), cover: formatMoney(loanSecondersNeeded(requestAmount)) })}
                </p>
              )}
              <div className="flex flex-col gap-1.5">
                <span className="text-xs tracking-wide text-muted-foreground uppercase">{t('loan.seconders')}</span>
                <p className="text-xs text-muted-foreground">{t('loan.seconderHint')}</p>
                {activeMembers.filter((m) => m.userId !== borrowerId).map((m) => (
                  <div key={m.userId} className="flex items-center gap-2">
                    <Checkbox
                      checked={pledges[m.userId] !== undefined}
                      aria-label={t('loan.seconderFor', { name: m.displayName })}
                      onCheckedChange={(checked) => setPledges((prev) => {
                        const next = { ...prev }
                        if (checked === true) next[m.userId] = ''
                        else delete next[m.userId]
                        return next
                      })}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm">{m.displayName}</span>
                    {pledges[m.userId] !== undefined && (
                      <Input
                        aria-label={t('loan.pledgeFor', { name: m.displayName })}
                        className="w-28"
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        placeholder={t('loan.pledge')}
                        value={pledges[m.userId]}
                        onChange={(e) => setPledges((prev) => ({ ...prev, [m.userId]: e.target.value }))}
                      />
                    )}
                  </div>
                ))}
              </div>
              <Button type="submit" size="lg" className="min-h-11" disabled={action.isPending || !navigator.onLine}>{t('loan.submit')}</Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      {pending.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-serif text-2xl">{t('loan.openLoans')}</h2>
          {pending.map((loan) => {
            const seconders = secondersOf(loan.id)
            const mine = seconders.find((s) => s.userId === userId)
            const noAppPending = treasurer ? seconders.filter((s) => s.status === 'PENDING' && !members.find((m) => m.userId === s.userId)?.email) : []
            return (
              <Card key={loan.id}>
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="font-serif text-lg">{t('loan.loanFor', { name: name(loan.borrowerUserId) })}</strong>
                    <Badge variant="outline">{t(`loan.status.${loan.status}`)}</Badge>
                  </div>
                  <p className="text-sm">
                    {formatMoney(loan.principal)} · {t('loan.months', { n: loan.termMonths })} · {rateText(loan.interestRateBp)} {t('loan.perMonth')} · {t('loan.interestIs', { amount: formatMoney(loanInterestTotal(loan.principal, loan.interestRateBp, loan.termMonths)) })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {loan.interestOnly ? t('loan.interestOnly') : t('loan.standard')} · {t('loan.floatLocked', { amount: formatMoney(loan.borrowerFloat) })}
                  </p>
                  <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
                    {seconders.map((s) => (
                      <div key={s.userId} className="flex items-center justify-between gap-2 text-sm">
                        <span className="min-w-0 truncate">{name(s.userId)} · {formatMoney(s.amount)}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{t(`loan.seconderStatus.${s.status}`)}</span>
                      </div>
                    ))}
                  </div>
                  {loan.status === 'PENDING' && mine?.status === 'PENDING' && (
                    <div className="flex flex-wrap gap-2">
                      <Button disabled={action.isPending || !navigator.onLine} onClick={() => answer(loan.id, undefined, true)}>{t('loan.approve')}</Button>
                      <Button variant="secondary" disabled={action.isPending || !navigator.onLine} onClick={() => answer(loan.id, undefined, false)}>{t('loan.decline')}</Button>
                    </div>
                  )}
                  {loan.status === 'PENDING' && noAppPending.map((s) => (
                    <div key={s.userId} className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">{t('loan.forNoApp', { name: name(s.userId) })}</span>
                      <Button size="sm" disabled={action.isPending || !navigator.onLine} onClick={() => answer(loan.id, s.userId, true)}>{t('loan.approve')}</Button>
                      <Button size="sm" variant="secondary" disabled={action.isPending || !navigator.onLine} onClick={() => answer(loan.id, s.userId, false)}>{t('loan.decline')}</Button>
                    </div>
                  ))}
                  {loan.status === 'APPROVED' && treasurer && openForm !== `give:${loan.id}` && (
                    <Button className="self-start" onClick={() => { setOpenForm(`give:${loan.id}`); setMethod('CASH') }}>{t('loan.give')}</Button>
                  )}
                  {loan.status === 'APPROVED' && openForm === `give:${loan.id}` && (
                    <form onSubmit={(e) => void recordLoanMoney(e, 'disburseLoan', loan.id)}>
                      <FieldGroup>
                        <p className="text-sm text-muted-foreground">{t('loan.giveHint')}</p>
                        <MoneyFields id={`give-${loan.id}`} method={method} setMethod={setMethod} />
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" size="lg" className="min-h-11">{t('loan.give')}</Button>
                          <Button type="button" variant="secondary" size="lg" className="min-h-11" onClick={() => setOpenForm(undefined)}>{t('form.cancel')}</Button>
                        </div>
                      </FieldGroup>
                    </form>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-serif text-2xl">{t('loan.active')}</h2>
        {activeLoans.length === 0 && <Empty><EmptyHeader><EmptyDescription>{t('loan.none')}</EmptyDescription></EmptyHeader></Empty>}
        {activeLoans.map((loan) => {
          const totals = loanTotals(loan, entries)
          const overdue = loanOverdue(loan, new Date())
          return (
            <Card key={loan.id}>
              <CardContent className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="font-serif text-lg">{t('loan.loanFor', { name: name(loan.borrowerUserId) })}</strong>
                  {overdue ? <Badge variant="destructive">{t('loan.overdue')}</Badge> : loan.dueAt && <Badge variant="outline">{t('loan.due', { date: formatDay(loan.dueAt) })}</Badge>}
                </div>
                <p className="text-sm">
                  {formatMoney(loan.principal)} · {t('loan.months', { n: loan.termMonths })} · {rateText(loan.interestRateBp)} {t('loan.perMonth')} · {loan.interestOnly ? t('loan.interestOnly') : t('loan.standard')}
                </p>
                <div className="grid grid-cols-2 gap-1 text-xs text-muted-foreground">
                  <span>{t('loan.monthly', { amount: formatMoney(totals.monthlyInterest) })}</span>
                  <span>{t('loan.interestIs', { amount: formatMoney(totals.interest) })}</span>
                  <span>{t('loan.principalPaid', { amount: formatMoney(totals.principalPaid) })}</span>
                  <span>{t('loan.interestPaid', { amount: formatMoney(totals.interestPaid) })}</span>
                </div>
                <p className="text-sm font-medium">{t('loan.outstanding', { amount: formatMoney(totals.outstanding) })}</p>
                {treasurer && (
                  <div className="flex flex-wrap gap-2">
                    {openForm !== `pay:${loan.id}` && <Button onClick={() => { setOpenForm(`pay:${loan.id}`); setMethod('CASH'); setPayInterestOnly(!!loan.interestOnly) }}>{t('loan.recordPayment')}</Button>}
                    {overdue && <Button variant="destructive" onClick={() => void markDefault(loan)}>{t('loan.markDefault')}</Button>}
                  </div>
                )}
                {treasurer && openForm === `pay:${loan.id}` && (
                  <form onSubmit={(e) => void recordLoanMoney(e, 'recordLoanPayment', loan.id, payInterestOnly)}>
                    <FieldGroup>
                      <Field>
                        <FieldLabel htmlFor={`pay-amount-${loan.id}`}>{t('pay.amount', { currency: group.currency })}</FieldLabel>
                        <Input
                          id={`pay-amount-${loan.id}`}
                          name="amount"
                          type="number"
                          min={1}
                          max={payInterestOnly ? totals.outstandingInterest : totals.outstanding}
                          step={1}
                          required
                          inputMode="numeric"
                          defaultValue={String(payInterestOnly ? Math.min(totals.monthlyInterest, totals.outstandingInterest) : totals.outstanding)}
                        />
                      </Field>
                      <Field orientation="horizontal">
                        <Checkbox checked={payInterestOnly} onCheckedChange={(checked) => setPayInterestOnly(checked === true)} aria-label={t('loan.payInterestOnly')} />
                        <FieldLabel>{t('loan.payInterestOnly')}</FieldLabel>
                      </Field>
                      <MoneyFields id={`pay-${loan.id}`} method={method} setMethod={setMethod} />
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" size="lg" className="min-h-11">{t('loan.recordPayment')}</Button>
                        <Button type="button" variant="secondary" size="lg" className="min-h-11" onClick={() => setOpenForm(undefined)}>{t('form.cancel')}</Button>
                      </div>
                    </FieldGroup>
                  </form>
                )}
                <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
                  {secondersOf(loan.id).map((s) => (
                    <div key={s.userId} className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="truncate">{t('loan.secondedBy', { name: name(s.userId) })} · {formatMoney(s.amount)}</span>
                      <span>{t(`loan.seconderStatus.${s.status}`)}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )
        })}
      </section>

      {past.length > 0 && (
        <Accordion className="rounded-xl bg-card ring-1 ring-foreground/10">
          <AccordionItem value="past" className="border-b-0">
            <AccordionTrigger className="px-4 py-3">{t('loan.history')}</AccordionTrigger>
            <AccordionContent className="flex flex-col gap-2 px-4">
              {past.map((loan) => {
                const totals = loanTotals(loan, entries)
                return (
                  <Card key={loan.id}><CardContent className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-serif">{t('loan.loanFor', { name: name(loan.borrowerUserId) })}</span>
                      <Badge variant="outline">{t(`loan.status.${loan.status}`)}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatMoney(loan.principal)} · {t('loan.months', { n: loan.termMonths })} · {t('loan.interestIs', { amount: formatMoney(totals.interest) })}
                      {loan.closedAt ? ` · ${formatDate(loan.closedAt)}` : ''}
                    </p>
                  </CardContent></Card>
                )
              })}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}

        </TabsContent>
      </Tabs>
    </main>
  )
}

/** Method, transaction ID when needed, and an optional receipt photo. */
function MoneyFields({ id, method, setMethod }: { id: string; method: string; setMethod: (m: string) => void }) {
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`method-${id}`}>{t('pay.method')}</FieldLabel>
        <NativeSelect id={`method-${id}`} name="method" className="w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
          {METHODS.map((m) => <NativeSelectOption key={m} value={m}>{t(`method.${m}`)}</NativeSelectOption>)}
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

