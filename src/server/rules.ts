// Pure business rules shared by the record-entry function, the scheduler and the web app.
// No AWS imports here: everything is unit-tested in tests/rules.test.ts.
// All amounts are whole UGX integers (constitution I).

export type EntryType =
  | 'CONTRIBUTION' | 'LEVY' | 'FINE' | 'FINE_PAYMENT' | 'WELFARE_COVER' | 'COVER_REPAYMENT'
  | 'PAYOUT' | 'REFUND' | 'WELFARE_OUT' | 'UT_DEPOSIT' | 'UT_WITHDRAWAL' | 'UT_VALUATION'
  | 'SAVINGS_DEPOSIT' | 'SAVINGS_WITHDRAWAL' | 'SAVINGS_INTEREST' | 'SAVINGS_SEIZED' | 'SAVINGS_TO_CONTRIBUTION'
  | 'LOAN_DISBURSED' | 'LOAN_PRINCIPAL' | 'LOAN_INTEREST'
  | 'REVERSAL'
export type Method = 'CASH' | 'MTN_MOMO' | 'AIRTEL_MONEY' | 'BANK'
export type Role = 'MEMBER' | 'TREASURER' | 'SIGNATORY'
/** WAITING = joined mid-rotation; starts paying and joins the payout order next rotation. */
export type MemberStatus = 'ACTIVE' | 'EXITING' | 'EXITED' | 'WAITING'
export type UtSource = 'WELFARE' | 'CONTRIBUTION' | 'PAYOUT'

export const METHODS: Method[] = ['CASH', 'MTN_MOMO', 'AIRTEL_MONEY', 'BANK']

export interface Entry {
  id: string
  type: EntryType
  amount: number
  userId?: string | null
  cycleNumber?: number | null
  paymentId?: string | null
  source?: UtSource | string | null
  reversesId?: string | null
  /** The passed proposal or withdrawal request this entry carries out. */
  refId?: string | null
  paymentMethod?: Method | string | null
  recordedBy?: string | null
  recordedAt: string
}

export interface Member {
  userId: string
  role: Role | string
  status: MemberStatus | string
  displayName?: string | null
}

/** A business-rule failure. The message is the stable error code (contracts/graphql.md). */
export class RuleError extends Error {
  code: string
  detail?: string
  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
    this.detail = detail
  }
}

const MINUTE = 60_000

/** Entries that count: not reversals and not reversed (directly or via their whole payment). */
export function live<E extends Entry>(entries: E[]): E[] {
  const reversed = new Set(entries.filter((e) => e.type === 'REVERSAL').map((e) => e.reversesId))
  return entries.filter(
    (e) => e.type !== 'REVERSAL' && !reversed.has(e.id) && !(e.paymentId && reversed.has(e.paymentId)),
  )
}

export function isReversed(entries: Entry[], targetId: string): boolean {
  return entries.some((e) => e.type === 'REVERSAL' && e.reversesId === targetId)
}

const sum = (entries: Entry[], pred: (e: Entry) => boolean) =>
  entries.reduce((total, e) => (pred(e) ? total + e.amount : total), 0)

const forMemberCycle = (userId: string, cycle: number) => (e: Entry) =>
  e.userId === userId && e.cycleNumber === cycle

/** Member's own money paid toward this cycle's contribution (pot share + invested share). */
export function ownPaidThisCycle(entries: Entry[], userId: string, cycle: number): number {
  const mine = forMemberCycle(userId, cycle)
  return sum(live(entries), (e) =>
    mine(e) && (e.type === 'CONTRIBUTION' || (e.type === 'UT_DEPOSIT' && e.source === 'CONTRIBUTION')),
  )
}

/** Counts toward "fully paid" (FR-007a): own contributions plus any welfare cover. */
export function paidThisCycle(entries: Entry[], userId: string, cycle: number): number {
  const mine = forMemberCycle(userId, cycle)
  return ownPaidThisCycle(entries, userId, cycle) + sum(live(entries), (e) => mine(e) && e.type === 'WELFARE_COVER')
}

export function investedThisCycle(entries: Entry[], userId: string, cycle: number): number {
  const mine = forMemberCycle(userId, cycle)
  return sum(live(entries), (e) => mine(e) && e.type === 'UT_DEPOSIT' && e.source === 'CONTRIBUTION')
}

export const isFullyPaid = (entries: Entry[], userId: string, cycle: number, contributionAmount: number) =>
  paidThisCycle(entries, userId, cycle) >= contributionAmount

export function pot(entries: Entry[], cycle: number): number {
  const l = live(entries).filter((e) => e.cycleNumber === cycle)
  return (
    sum(l, (e) => e.type === 'CONTRIBUTION' || e.type === 'WELFARE_COVER') -
    sum(l, (e) => e.type === 'PAYOUT' || (e.type === 'UT_DEPOSIT' && e.source === 'PAYOUT'))
  )
}

export function welfare(entries: Entry[]): number {
  const l = live(entries)
  return (
    sum(l, (e) => e.type === 'LEVY' || e.type === 'FINE_PAYMENT' || e.type === 'COVER_REPAYMENT') -
    sum(l, (e) => e.type === 'WELFARE_OUT' || e.type === 'WELFARE_COVER' || (e.type === 'UT_DEPOSIT' && e.source === 'WELFARE'))
  )
}

export function utBookValue(entries: Entry[]): number {
  const l = live(entries)
  return sum(l, (e) => e.type === 'UT_DEPOSIT') - sum(l, (e) => e.type === 'UT_WITHDRAWAL')
}

export function utValue(entries: Entry[]): number | null {
  const vals = live(entries).filter((e) => e.type === 'UT_VALUATION')
  if (!vals.length) return null
  return vals.reduce((a, b) => (a.recordedAt >= b.recordedAt ? a : b)).amount
}

export interface Owes {
  contribution: number
  levy: number
  fines: number
  cover: number
}

export const owesTotal = (o: Owes) => o.contribution + o.levy + o.fines + o.cover

/**
 * What a member owes now.
 * @param cyclesDue number of cycles (including the current one) in which this member had contributions due — drives the levy
 * @param due whether the member has a contribution due in the current cycle
 */
export function owes(
  entries: Entry[],
  userId: string,
  currentCycle: number,
  c: { contributionAmount: number; welfareLevy: number },
  cyclesDue: number,
  due: boolean,
): Owes {
  const l = live(entries).filter((e) => e.userId === userId)
  // ponytail: a fine reversed after it was paid leaves a credit; clamped to 0, treasurer refunds off-app.
  return {
    contribution: due ? Math.max(0, c.contributionAmount - paidThisCycle(entries, userId, currentCycle)) : 0,
    levy: Math.max(0, c.welfareLevy * cyclesDue - sum(l, (e) => e.type === 'LEVY')),
    fines: Math.max(0, sum(l, (e) => e.type === 'FINE') - sum(l, (e) => e.type === 'FINE_PAYMENT')),
    cover: Math.max(0, sum(l, (e) => e.type === 'WELFARE_COVER') - sum(l, (e) => e.type === 'COVER_REPAYMENT')),
  }
}

export interface Part {
  type: EntryType
  amount: number
  source?: UtSource
}

/**
 * Split one pay-in (FR-017): contribution → levy → fines → welfare cover; remainder is OVERPAYMENT.
 * With an invested percentage the contribution part is split so that, across all of the member's
 * payments this cycle, invested = floor(ownPaid × pct / 100) — no rounding drift (research R15).
 */
export function allocatePayment(
  amount: number,
  o: Owes,
  investedPercent: number,
  ownPaidSoFar: number,
  investedSoFar: number,
): Part[] {
  if (!Number.isInteger(amount) || amount <= 0) throw new RuleError('VALIDATION', 'amount must be a positive whole number')
  let left = amount
  const parts: Part[] = []
  const take = (owed: number) => {
    const n = Math.min(left, owed)
    left -= n
    return n
  }

  const c = take(o.contribution)
  if (c > 0) {
    const investedTarget = Math.floor(((ownPaidSoFar + c) * investedPercent) / 100)
    const invested = Math.max(0, Math.min(c, investedTarget - investedSoFar))
    if (c - invested > 0) parts.push({ type: 'CONTRIBUTION', amount: c - invested })
    if (invested > 0) parts.push({ type: 'UT_DEPOSIT', amount: invested, source: 'CONTRIBUTION' })
  }
  const levy = take(o.levy)
  if (levy > 0) parts.push({ type: 'LEVY', amount: levy })
  const fine = take(o.fines)
  if (fine > 0) parts.push({ type: 'FINE_PAYMENT', amount: fine })
  const cover = take(o.cover)
  if (cover > 0) parts.push({ type: 'COVER_REPAYMENT', amount: cover })

  if (left > 0) throw new RuleError('OVERPAYMENT', `${left} more than owed`)
  return parts
}

/** Members with contributions due in a cycle: ACTIVE or EXITING (FR-016). */
export const dueMembers = <M extends Member>(members: M[]) =>
  members.filter((m) => m.status === 'ACTIVE' || m.status === 'EXITING')

export function shortMembers<M extends Member>(members: M[], entries: Entry[], cycle: number, contributionAmount: number): M[] {
  return dueMembers(members).filter((m) => !isFullyPaid(entries, m.userId, cycle, contributionAmount))
}

/** FR-007b: payout only when every member due is fully paid. */
export const payoutAllowed = (members: Member[], entries: Entry[], cycle: number, contributionAmount: number) =>
  shortMembers(members, entries, cycle, contributionAmount).length === 0

/** Late members at the deadline = members still short (FR-007). */
export const lateMembers = shortMembers

export const fineId = (groupId: string, cycle: number, userId: string) => `fine#${groupId}#${cycle}#${userId}`

/**
 * A payment recorded (on the phone) before the deadline but synced after the automatic fine:
 * returns the fine to reverse if the member is now fully paid (research R13).
 */
export function fineToReverse(
  entries: Entry[],
  groupId: string,
  userId: string,
  cycle: number,
  deadline: string,
  paymentRecordedAt: string,
  contributionAmount: number,
): string | null {
  if (paymentRecordedAt > deadline) return null
  if (!isFullyPaid(entries, userId, cycle, contributionAmount)) return null
  const id = fineId(groupId, cycle, userId)
  return live(entries).some((e) => e.id === id) ? id : null
}

/** Next payout recipient in this rotation: first in payout order not EXITED and not yet paid out. */
export function nextRecipient(payoutOrder: string[], members: Member[], alreadyReceived: Set<string>): string | null {
  const byId = new Map(members.map((m) => [m.userId, m]))
  return payoutOrder.find((u) => byId.get(u)?.status === 'ACTIVE' && !alreadyReceived.has(u)) ?? null
}

/** Readmitting: someone still leaving just stays; someone who left rejoins at the next round. */
export const readmitStatus = (status: string): MemberStatus | null =>
  status === 'EXITING' ? 'ACTIVE' : status === 'EXITED' ? 'WAITING' : null

/** Two members swap their payout turns. */
export const swapOrder = (order: string[], a: string, b: string): string[] =>
  order.map((u) => (u === a ? b : u === b ? a : u))

/** Started = a cycle is open, or at least one round has finished (between rounds no cycle is open). */
export const hasStarted = (g: { currentCycle: number | null; rotationsCompleted: number }) => g.currentCycle != null || g.rotationsCompleted > 0

/** FR-016: exiting after receiving the pot → keeps paying (EXITING); before → EXITED now, refund due later. */
export const exitStatus = (hasReceived: boolean): MemberStatus => (hasReceived ? 'EXITING' : 'EXITED')

/** Refund due to a member who exited before receiving a payout: their pot contributions minus refunds paid. */
export function refundDue(entries: Entry[], userId: string, rotationCycles: number[]): number {
  const l = live(entries).filter((e) => e.userId === userId)
  const paid = sum(l, (e) => e.type === 'CONTRIBUTION' && rotationCycles.includes(e.cycleNumber ?? -1))
  return Math.max(0, paid - sum(l, (e) => e.type === 'REFUND'))
}

export interface CycleLike {
  number: number
  rotation: number
  status: string
  recipientUserId: string
}

/** Cycles of every rotation in which this member has not received the pot (refunds come from these). */
export function cyclesWithoutPayoutTo(cycles: CycleLike[], userId: string): number[] {
  const out: number[] = []
  for (const r of new Set(cycles.map((x) => x.rotation))) {
    const inR = cycles.filter((x) => x.rotation === r)
    if (!inR.some((x) => x.status === 'COMPLETE' && x.recipientUserId === userId)) out.push(...inR.map((x) => x.number))
  }
  return out
}

export const normaliseTxnId = (id: string) => id.replace(/\s+/g, '').toUpperCase()
export const txnRequired = (m: string) => m === 'MTN_MOMO' || m === 'AIRTEL_MONEY'
/** The cycle's recipient pays their own dues out of their payout: no money changes hands. */
export const OFFSET = 'PAYOUT_OFFSET'
/** What the recipient's payout already covers of their own dues this cycle (handed over as less cash). */
export const offsetThisCycle = (entries: Entry[], userId: string, cycle: number) =>
  sum(live(entries), (e) => e.userId === userId && e.cycleNumber === cycle && e.paymentMethod === OFFSET)
export const txnKey = (groupId: string, method: string, txnId: string) => `${groupId}#${method}#${normaliseTxnId(txnId)}`

/** Role rules (FR-010a): one role each, 1–2 treasurers. Returns an error code or null. */
export function roleChangeError(members: Member[], userId: string, newRole: Role): string | null {
  const after = members.map((m) => (m.userId === userId ? { ...m, role: newRole } : m))
  if (!members.some((m) => m.userId === userId)) after.push({ userId, role: newRole, status: 'ACTIVE' })
  const treasurers = dueMembers(after).filter((m) => m.role === 'TREASURER').length
  if (treasurers > 2 || treasurers < 1) return 'TREASURER_LIMIT'
  return null
}

export const MAX_MEMBERS = 30
export const MIN_MEMBERS = 2
/** FR-002a: room for one more member? */
export const groupHasRoom = (members: Member[]) => dueMembers(members).length < MAX_MEMBERS

/** Device time must not be in the future (> 5 min skew) or before the cycle/group started (research R13). */
export function checkRecordedAt(recordedAt: string, now: Date, notBefore: string): void {
  const t = Date.parse(recordedAt)
  if (Number.isNaN(t) || t > now.getTime() + 5 * MINUTE || t < Date.parse(notBefore)) {
    throw new RuleError('CLOCK_INVALID')
  }
}

/**
 * FR-017a: a cash payment by the other treasurer for the same member, cycle and total within 10 minutes.
 */
export function possibleCashDuplicate(
  entries: Entry[],
  p: { userId: string; cycle: number; amount: number; recordedBy: string; recordedAt: string },
): boolean {
  const totals = new Map<string, { amount: number; e: Entry }>()
  for (const e of live(entries)) {
    if (!e.paymentId || e.paymentMethod !== 'CASH' || e.userId !== p.userId || e.cycleNumber !== p.cycle) continue
    const t = totals.get(e.paymentId) ?? { amount: 0, e }
    t.amount += e.amount
    totals.set(e.paymentId, t)
  }
  const at = Date.parse(p.recordedAt)
  return [...totals.values()].some(
    ({ amount, e }) =>
      amount === p.amount && e.recordedBy !== p.recordedBy && Math.abs(Date.parse(e.recordedAt) - at) <= 10 * MINUTE,
  )
}

/** Deadline for a cycle starting at `startsAt`. */
export function cycleDates(startsAt: Date, frequency: string, deadlineDayOffset: number) {
  const days = frequency === 'DAILY' ? 1 : frequency === 'WEEKLY' ? 7 : frequency === 'FORTNIGHTLY' ? 14 : 30
  const offset = Math.min(Math.max(deadlineDayOffset, 0), days)
  const deadline = new Date(startsAt.getTime() + offset * 86_400_000)
  const next = new Date(startsAt.getTime() + days * 86_400_000)
  return { deadline: deadline.toISOString(), nextStart: next.toISOString() }
}

/** Deterministic lottery (Fisher–Yates with a seeded LCG) so any member can re-check the draw. */
export function drawOrder(userIds: string[], seed: string): string[] {
  let s = [...seed].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 2166136261)
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  const out = [...userIds].sort()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// ---------- votes (FR-004a, research R14) ----------

export type ProposalKind = 'RULE_CHANGE' | 'WELFARE_OUT' | 'WELFARE_COVER' | 'INVESTED_PERCENT' | 'ROLE_CHANGE' | 'SHORT_PAYOUT'
export const PROPOSAL_KINDS: ProposalKind[] = ['WELFARE_OUT', 'WELFARE_COVER', 'RULE_CHANGE', 'ROLE_CHANGE', 'INVESTED_PERCENT', 'SHORT_PAYOUT']
export type Decision = 'OPEN' | 'PASSED' | 'REJECTED'
export const VOTE_DAYS = 7

/** Pass once yes > half of eligible; fail once that can no longer happen (non-voters count as no). */
export function decide(yes: number, no: number, eligible: number): Decision {
  if (yes * 2 > eligible) return 'PASSED'
  if ((eligible - no) * 2 <= eligible) return 'REJECTED'
  return 'OPEN'
}

export const votesNeeded = (eligible: number) => Math.floor(eligible / 2) + 1

/** Who may vote on a new proposal: ACTIVE + EXITING members, frozen at creation. */
export const eligibleAt = (members: Member[]) => dueMembers(members).map((m) => m.userId)

/** Constitution fields a RULE_CHANGE may set. */
export const RULE_FIELDS = ['contributionAmount', 'frequency', 'deadlineDayOffset', 'lateFine', 'welfareLevy', 'signatoriesRequired', 'exitRules'] as const

const wholeAtLeast = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max

/** Validate a proposal's payload; returns a VALIDATION detail, or null when fine. */
export function proposalError(kind: string, p: Record<string, unknown>, members: Member[]): string | null {
  const isMember = (u: unknown) => members.some((m) => m.userId === u && m.status !== 'EXITED')
  switch (kind) {
    case 'WELFARE_OUT':
      if (!wholeAtLeast(p.amount, 1)) return 'amount'
      if (!String(p.reason ?? '').trim()) return 'reason'
      if (p.userId != null && !isMember(p.userId)) return 'member'
      return null
    case 'WELFARE_COVER':
      if (!wholeAtLeast(p.amount, 1)) return 'amount'
      if (!isMember(p.userId)) return 'member'
      return null
    case 'ROLE_CHANGE':
      if (!isMember(p.userId)) return 'member'
      if (!['MEMBER', 'TREASURER', 'SIGNATORY'].includes(String(p.role))) return 'role'
      return roleChangeError(members, String(p.userId), p.role as Role)
    case 'INVESTED_PERCENT':
      return wholeAtLeast(p.investedPercent, 0, 100) ? null : 'investedPercent'
    case 'SHORT_PAYOUT':
      // Pay this cycle's recipient what has been collected, without waiting for everyone (the unpaid share is not carried forward).
      if (!wholeAtLeast(p.cycle, 1)) return 'cycle'
      if (!String(p.reason ?? '').trim()) return 'reason'
      return null
    case 'RULE_CHANGE': {
      const keys = Object.keys(p)
      if (!keys.length || keys.some((k) => !(RULE_FIELDS as readonly string[]).includes(k))) return 'fields'
      if ('contributionAmount' in p && !wholeAtLeast(p.contributionAmount, 1)) return 'contributionAmount'
      if ('frequency' in p && !['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY'].includes(String(p.frequency))) return 'frequency'
      if ('deadlineDayOffset' in p && !wholeAtLeast(p.deadlineDayOffset, 0, 30)) return 'deadlineDayOffset'
      if ('lateFine' in p && !wholeAtLeast(p.lateFine, 0)) return 'lateFine'
      if ('welfareLevy' in p && !wholeAtLeast(p.welfareLevy, 0)) return 'welfareLevy'
      if ('signatoriesRequired' in p && !wholeAtLeast(p.signatoriesRequired, 2, 3)) return 'signatoriesRequired'
      return null
    }
    default:
      return 'kind'
  }
}

/** FR-012: the invested percentage unlocks when the group is 12 calendar months old. */
export function isYearOld(startedAt: string, now: Date): boolean {
  const d = new Date(startedAt)
  d.setUTCMonth(d.getUTCMonth() + 12)
  return now >= d
}

// ---------- unit trust (FR-009, FR-010, FR-010a) ----------

/** Why unit-trust tracking is locked, or null when it is open. */
export function utLockReason(rotationsCompleted: number, members: Member[], signatoriesRequired: number): 'ROTATION' | 'TREASURER' | 'SIGNATORIES' | null {
  if (rotationsCompleted < 1) return 'ROTATION'
  const current = dueMembers(members)
  if (!current.some((m) => m.role === 'TREASURER')) return 'TREASURER'
  if (current.filter((m) => m.role === 'SIGNATORY').length < signatoriesRequired) return 'SIGNATORIES'
  return null
}

/** Distinct signatories approving a withdrawal request. */
export const approvalsCount = (approvals: { signatoryUserId: string }[]) => new Set(approvals.map((a) => a.signatoryUserId)).size

export const withdrawalApproved = (approvals: { signatoryUserId: string }[], required: number) => approvalsCount(approvals) >= required

/** How much of this cycle's contribution a member still lacks — the most a welfare cover may be. */
export const shortfall = (entries: Entry[], userId: string, cycle: number, contributionAmount: number) =>
  Math.max(0, contributionAmount - paidThisCycle(entries, userId, cycle))

/** Whether a passed proposal has already been used by a live ledger entry (refId). */
export const proposalUsed = (entries: Entry[], proposalId: string) => live(entries).some((e) => e.refId === proposalId)

// ---------- savings and loans ----------

/** Borrower must hold at least 10% of the loan as their own free savings (the float). */
export const LOAN_FLOAT_BP = 1_000
export const MAX_LOAN_MONTHS = 60
export const MAX_INTEREST_BP = 10_000 // 100% per month
export const loanOpenStatus = (status: string) => status === 'PENDING' || status === 'APPROVED' || status === 'ACTIVE'

/** Monthly interest in whole currency, truncated; simple interest over the term is this times the months. */
export const loanMonthlyInterest = (principal: number, rateBp: number) => Math.floor((principal * rateBp) / 10_000)
export const loanInterestTotal = (principal: number, rateBp: number, termMonths: number) => loanMonthlyInterest(principal, rateBp) * termMonths
export const loanFloat = (principal: number) => Math.ceil((principal * LOAN_FLOAT_BP) / 10_000)
/** The float plus the seconders' pledges must cover the principal; unpaid interest is not taken on default. */
export const loanSecondersNeeded = (principal: number) => Math.max(0, principal - loanFloat(principal))

export interface LoanLike {
  id: string
  borrowerUserId: string
  principal: number
  termMonths: number
  interestRateBp: number
  interestOnly: boolean | number
  status: string
  borrowerFloat: number
  startsAt?: string | null
  dueAt?: string | null
}
export interface SeconderLike {
  loanId: string
  userId: string
  amount: number
  status: string
}

/** A member's savings balance: deposits + interest shares, minus withdrawals and money taken on a default. */
export function savingsBalance(entries: Entry[], userId: string): number {
  const mine = live(entries).filter((e) => e.userId === userId)
  const credit = sum(mine, (e) => e.type === 'SAVINGS_DEPOSIT' || e.type === 'SAVINGS_INTEREST')
  const debit = sum(mine, (e) => e.type === 'SAVINGS_WITHDRAWAL' || e.type === 'SAVINGS_SEIZED' || e.type === 'SAVINGS_TO_CONTRIBUTION')
  return credit - debit
}

/** Cash in the savings pool right now: deposits and loan interest in, less withdrawals and money lent out. */
export function savingsPool(entries: Entry[]): number {
  const l = live(entries)
  const inCash = sum(l, (e) => e.type === 'SAVINGS_DEPOSIT' || e.type === 'LOAN_INTEREST')
  const outCash = sum(l, (e) => e.type === 'SAVINGS_WITHDRAWAL' || e.type === 'SAVINGS_TO_CONTRIBUTION' || e.type === 'LOAN_DISBURSED')
  return inCash + sum(l, (e) => e.type === 'LOAN_PRINCIPAL') - outCash
}

/** Interest shares credited to a member's savings (or the whole group when userId is omitted). */
export function interestEarned(entries: Entry[], userId?: string): number {
  return sum(live(entries), (e) => e.type === 'SAVINGS_INTEREST' && (userId == null || e.userId === userId))
}

/** Savings locked as the borrower's float or pledged by seconders on open loans. */
export function pledgedSavings(loans: LoanLike[], seconders: SeconderLike[], userId: string): number {
  const open = new Map(loans.filter((l) => loanOpenStatus(l.status)).map((l) => [l.id, l]))
  let total = 0
  for (const l of open.values()) if (l.borrowerUserId === userId) total += l.borrowerFloat
  for (const s of seconders) {
    if (s.userId === userId && (s.status === 'PENDING' || s.status === 'APPROVED') && open.has(s.loanId)) total += s.amount
  }
  return total
}

/** Savings a member can withdraw now: their balance less pledges, and no more than the pool holds. */
export function freeSavings(entries: Entry[], loans: LoanLike[], seconders: SeconderLike[], userId: string): number {
  return Math.max(0, Math.min(savingsBalance(entries, userId) - pledgedSavings(loans, seconders, userId), savingsPool(entries)))
}

export function loanTotals(loan: LoanLike, entries: Entry[]) {
  const l = live(entries).filter((e) => e.refId === loan.id)
  const principalPaid = sum(l, (e) => e.type === 'LOAN_PRINCIPAL')
  const interestPaid = sum(l, (e) => e.type === 'LOAN_INTEREST')
  const monthlyInterest = loanMonthlyInterest(loan.principal, loan.interestRateBp)
  const interest = monthlyInterest * loan.termMonths
  const outstandingPrincipal = Math.max(0, loan.principal - principalPaid)
  const outstandingInterest = Math.max(0, interest - interestPaid)
  return {
    monthlyInterest, interest, principalPaid, interestPaid,
    outstandingPrincipal, outstandingInterest, outstanding: outstandingPrincipal + outstandingInterest,
  }
}

export const loanOverdue = (loan: LoanLike, now: Date) => loan.status === 'ACTIVE' && !!loan.dueAt && now.getTime() >= Date.parse(loan.dueAt)

export const addMonths = (date: Date, months: number) => {
  const d = new Date(date.getTime())
  d.setUTCMonth(d.getUTCMonth() + months)
  return d
}

/** Split an interest payment between depositors in proportion to their savings balances (largest remainder). */
export function allocateInterest(amount: number, balances: { userId: string; balance: number }[]): { userId: string; amount: number }[] {
  if (!Number.isInteger(amount) || amount <= 0) return []
  const positive = balances.filter((b) => b.balance > 0)
  const total = positive.reduce((s, b) => s + b.balance, 0)
  if (total <= 0) return []
  const shares = positive.map((b) => {
    const exact = (amount * b.balance) / total
    const base = Math.floor(exact)
    return { userId: b.userId, amount: base, frac: exact - base }
  })
  let left = amount - shares.reduce((s, x) => s + x.amount, 0)
  const order = [...shares].sort((a, b) => b.frac - a.frac || a.userId.localeCompare(b.userId))
  for (let i = 0; left > 0; i = (i + 1) % order.length, left--) order[i]!.amount += 1
  return shares.filter((s) => s.amount > 0).map(({ userId, amount: n }) => ({ userId, amount: n }))
}

/** On default: the unpaid principal from the borrower's float first, then seconders pro-rata to their pledges. */
export function defaultSeizures(loan: LoanLike, seconders: SeconderLike[], outstanding: number) {
  const seizures: { userId: string; amount: number }[] = []
  let left = Math.max(0, outstanding)
  const take = (userId: string, cap: number) => {
    const n = Math.min(left, Math.max(0, cap))
    if (n > 0) {
      seizures.push({ userId, amount: n })
      left -= n
    }
  }
  take(loan.borrowerUserId, loan.borrowerFloat)
  const list = seconders.filter((s) => s.loanId === loan.id && s.status !== 'DECLINED')
  const totalPledged = list.reduce((s, x) => s + x.amount, 0)
  if (left > 0 && totalPledged > 0) {
    const shares = list.map((s) => {
      const exact = (left * s.amount) / totalPledged
      const base = Math.floor(exact)
      return { userId: s.userId, cap: s.amount, amount: base, frac: exact - base }
    })
    let rem = left - shares.reduce((s, x) => s + x.amount, 0)
    const order = [...shares].sort((a, b) => b.frac - a.frac || a.userId.localeCompare(b.userId))
    for (let i = 0; rem > 0; i = (i + 1) % order.length, rem--) order[i]!.amount += 1
    for (const s of shares) {
      const n = Math.min(s.amount, s.cap, left)
      if (n > 0) {
        seizures.push({ userId: s.userId, amount: n })
        left -= n
      }
    }
  }
  return { seizures, unseized: left }
}
