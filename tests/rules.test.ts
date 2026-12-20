import { describe, expect, it } from 'vitest'
import {
  allocatePayment, approvalsCount, checkRecordedAt, cycleDates, cyclesWithoutPayoutTo, decide, drawOrder, eligibleAt, isYearOld,
  proposalError, proposalUsed, shortfall, utLockReason, votesNeeded, withdrawalApproved, exitStatus, fineId, fineToReverse, groupHasRoom,
  investedThisCycle, lateMembers, live, nextRecipient, normaliseTxnId, owes, ownPaidThisCycle,
  paidThisCycle, payoutAllowed, possibleCashDuplicate, pot, refundDue, roleChangeError, RuleError,
  hasStarted, OFFSET, offsetThisCycle, readmitStatus, swapOrder, txnRequired, utBookValue, utValue, welfare, type Entry, type Member,
  allocateInterest, defaultSeizures, freeSavings, interestEarned, loanFloat, loanInterestTotal, loanMonthlyInterest, loanOverdue, loanSecondersNeeded, loanTotals,
  pledgedSavings, savingsBalance, savingsPool, type LoanLike, type SeconderLike,
} from '../src/server/rules'

let n = 0
const e = (p: Partial<Entry> & Pick<Entry, 'type' | 'amount'>): Entry => ({
  id: `e${++n}`, recordedAt: '2027-01-01T08:00:00.000Z', ...p,
})
const C = { contributionAmount: 50_000, welfareLevy: 5_000 }
const members: Member[] = [
  { userId: 'a', role: 'TREASURER', status: 'ACTIVE' },
  { userId: 'b', role: 'SIGNATORY', status: 'ACTIVE' },
  { userId: 'c', role: 'SIGNATORY', status: 'ACTIVE' },
]
const code = (f: () => unknown) => {
  try { f() } catch (err) { return (err as RuleError).code }
  return null
}

describe('balances reconcile to entries (SC-002)', () => {
  const entries = [
    e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'a', cycleNumber: 1 }),
    e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'b', cycleNumber: 1 }),
    e({ type: 'LEVY', amount: 5_000, userId: 'a' }),
    e({ type: 'FINE', amount: 5_000, userId: 'c' }),
    e({ type: 'FINE_PAYMENT', amount: 2_000, userId: 'c' }),
    e({ type: 'UT_DEPOSIT', amount: 4_000, source: 'WELFARE' }),
    e({ type: 'UT_VALUATION', amount: 4_100, recordedAt: '2027-03-01T00:00:00.000Z' }),
    e({ type: 'UT_VALUATION', amount: 4_050, recordedAt: '2027-02-01T00:00:00.000Z' }),
  ]
  it('pot, welfare, unit trust', () => {
    expect(pot(entries, 1)).toBe(100_000)
    expect(welfare(entries)).toBe(5_000 + 2_000 - 4_000)
    expect(utBookValue(entries)).toBe(4_000)
    expect(utValue(entries)).toBe(4_100)
  })
  it('an unpaid FINE does not raise welfare; FINE_PAYMENT does', () => {
    expect(welfare([e({ type: 'FINE', amount: 5_000, userId: 'c' })])).toBe(0)
    expect(welfare([e({ type: 'FINE_PAYMENT', amount: 5_000, userId: 'c' })])).toBe(5_000)
  })
  it('payout empties the pot', () => {
    expect(pot([...entries, e({ type: 'PAYOUT', amount: 100_000, cycleNumber: 1 })], 1)).toBe(0)
  })
})

describe('reversals', () => {
  it('excludes a reversed entry and the reversal itself', () => {
    const x = e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'a', cycleNumber: 1 })
    const r = e({ type: 'REVERSAL', amount: 50_000, reversesId: x.id })
    expect(live([x, r])).toEqual([])
  })
  it('reversing a payment id reverses all its parts', () => {
    const parts = [
      e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'a', cycleNumber: 1, paymentId: 'p1' }),
      e({ type: 'LEVY', amount: 5_000, userId: 'a', paymentId: 'p1' }),
    ]
    expect(live([...parts, e({ type: 'REVERSAL', amount: 55_000, reversesId: 'p1' })])).toEqual([])
  })
})

describe('allocatePayment (FR-017)', () => {
  const owed = { contribution: 50_000, levy: 5_000, fines: 0, cover: 0 }
  it('55,000 → contribution + levy', () => {
    expect(allocatePayment(55_000, owed, 0, 0, 0)).toEqual([
      { type: 'CONTRIBUTION', amount: 50_000 },
      { type: 'LEVY', amount: 5_000 },
    ])
  })
  it('60,000 with a fine owed → + fine payment', () => {
    expect(allocatePayment(60_000, { ...owed, fines: 5_000 }, 0, 0, 0).map((p) => p.type))
      .toEqual(['CONTRIBUTION', 'LEVY', 'FINE_PAYMENT'])
  })
  it('repays welfare cover last', () => {
    expect(allocatePayment(10_000, { contribution: 0, levy: 0, fines: 0, cover: 20_000 }, 0, 0, 0))
      .toEqual([{ type: 'COVER_REPAYMENT', amount: 10_000 }])
  })
  it('partial payment goes to contribution first', () => {
    expect(allocatePayment(30_000, owed, 0, 0, 0)).toEqual([{ type: 'CONTRIBUTION', amount: 30_000 }])
  })
  it('overpayment rejected; non-integer rejected', () => {
    expect(code(() => allocatePayment(60_000, owed, 0, 0, 0))).toBe('OVERPAYMENT')
    expect(code(() => allocatePayment(10.5, owed, 0, 0, 0))).toBe('VALIDATION')
  })
  it('20% invested: 50,000 → 40,000 pot + 10,000 unit trust', () => {
    expect(allocatePayment(50_000, { ...owed, levy: 0 }, 20, 0, 0)).toEqual([
      { type: 'CONTRIBUTION', amount: 40_000 },
      { type: 'UT_DEPOSIT', amount: 10_000, source: 'CONTRIBUTION' },
    ])
  })
  it('invested share never drifts across odd partial payments', () => {
    let paid = 0, invested = 0, owedC = 50_001
    for (const amt of [333, 7_777, 12_345, 29_546]) {
      const parts = allocatePayment(amt, { contribution: owedC, levy: 0, fines: 0, cover: 0 }, 15, paid, invested)
      const inv = parts.find((p) => p.type === 'UT_DEPOSIT')?.amount ?? 0
      paid += amt; invested += inv; owedC -= amt
    }
    expect(paid).toBe(50_001)
    expect(invested).toBe(Math.floor((50_001 * 15) / 100))
  })
})

describe('paid / owes', () => {
  const entries = [
    e({ type: 'CONTRIBUTION', amount: 40_000, userId: 'a', cycleNumber: 2 }),
    e({ type: 'UT_DEPOSIT', amount: 5_000, userId: 'a', cycleNumber: 2, source: 'CONTRIBUTION' }),
    e({ type: 'WELFARE_COVER', amount: 5_000, userId: 'a', cycleNumber: 2 }),
    e({ type: 'LEVY', amount: 5_000, userId: 'a' }),
    e({ type: 'FINE', amount: 5_000, userId: 'a' }),
  ]
  it('own vs total paid includes invested share and cover', () => {
    expect(ownPaidThisCycle(entries, 'a', 2)).toBe(45_000)
    expect(investedThisCycle(entries, 'a', 2)).toBe(5_000)
    expect(paidThisCycle(entries, 'a', 2)).toBe(50_000)
  })
  it('owes: levy for 2 cycles due, fine and cover outstanding', () => {
    expect(owes(entries, 'a', 2, C, 2, true)).toEqual({ contribution: 0, levy: 5_000, fines: 5_000, cover: 5_000 })
  })
})

describe('payout block and late members (FR-007, FR-007b)', () => {
  const entries = [
    e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'a', cycleNumber: 1 }),
    e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'b', cycleNumber: 1 }),
    e({ type: 'CONTRIBUTION', amount: 30_000, userId: 'c', cycleNumber: 1 }),
  ]
  it('blocked while c is short; allowed once covered', () => {
    expect(payoutAllowed(members, entries, 1, 50_000)).toBe(false)
    expect(lateMembers(members, entries, 1, 50_000).map((m) => m.userId)).toEqual(['c'])
    const covered = [...entries, e({ type: 'WELFARE_COVER', amount: 20_000, userId: 'c', cycleNumber: 1 })]
    expect(payoutAllowed(members, covered, 1, 50_000)).toBe(true)
  })
  it('EXITED members are not due', () => {
    const m = members.map((x) => (x.userId === 'c' ? { ...x, status: 'EXITED' } : x))
    expect(payoutAllowed(m, entries, 1, 50_000)).toBe(true)
  })
})

describe('late-sync fine reversal (research R13)', () => {
  const deadline = '2027-01-08T00:00:00.000Z'
  const fine = e({ type: 'FINE', amount: 5_000, userId: 'c', id: fineId('g', 1, 'c') })
  const paid = e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'c', cycleNumber: 1 })
  it('reverses when recorded before the deadline and now fully paid', () => {
    expect(fineToReverse([fine, paid], 'g', 'c', 1, deadline, '2027-01-07T10:00:00.000Z', 50_000)).toBe(fine.id)
  })
  it('keeps the fine when recorded after the deadline or still short', () => {
    expect(fineToReverse([fine, paid], 'g', 'c', 1, deadline, '2027-01-08T10:00:00.000Z', 50_000)).toBeNull()
    expect(fineToReverse([fine], 'g', 'c', 1, deadline, '2027-01-07T10:00:00.000Z', 50_000)).toBeNull()
  })
})

describe('exits and rotation (FR-016)', () => {
  it('exit status by position', () => {
    expect(exitStatus(true)).toBe('EXITING')
    expect(exitStatus(false)).toBe('EXITED')
  })
  it('next recipient skips exited and already-paid members', () => {
    const m = members.map((x) => (x.userId === 'b' ? { ...x, status: 'EXITED' } : x))
    expect(nextRecipient(['a', 'b', 'c'], m, new Set(['a']))).toBe('c')
    expect(nextRecipient(['a', 'b', 'c'], m, new Set(['a', 'c']))).toBeNull()
  })
  it('refund due = pot contributions this rotation minus refunds', () => {
    const entries = [
      e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'b', cycleNumber: 1 }),
      e({ type: 'CONTRIBUTION', amount: 50_000, userId: 'b', cycleNumber: 2 }),
      e({ type: 'REFUND', amount: 30_000, userId: 'b' }),
    ]
    expect(refundDue(entries, 'b', [1, 2])).toBe(70_000)
  })
})

describe('roles, group size, transaction ids, clock', () => {
  it('1–2 treasurers', () => {
    expect(roleChangeError(members, 'b', 'TREASURER')).toBeNull()
    const two = members.map((m) => (m.userId === 'b' ? { ...m, role: 'TREASURER' } : m))
    expect(roleChangeError(two, 'c', 'TREASURER')).toBe('TREASURER_LIMIT')
    expect(roleChangeError(members, 'a', 'MEMBER')).toBe('TREASURER_LIMIT')
  })
  it('max 30 members', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ userId: `u${i}`, role: 'MEMBER', status: 'ACTIVE' }))
    expect(groupHasRoom(many)).toBe(false)
    expect(groupHasRoom(many.slice(1))).toBe(true)
  })
  it('transaction ids', () => {
    expect(normaliseTxnId(' ab 12cd ')).toBe('AB12CD')
    expect(txnRequired('MTN_MOMO')).toBe(true)
    expect(txnRequired('CASH')).toBe(false)
  })
  it('clock bounds', () => {
    const now = new Date('2027-01-05T00:00:00.000Z')
    expect(code(() => checkRecordedAt('2027-01-05T00:04:00.000Z', now, '2027-01-01T00:00:00.000Z'))).toBeNull()
    expect(code(() => checkRecordedAt('2027-01-05T00:10:00.000Z', now, '2027-01-01T00:00:00.000Z'))).toBe('CLOCK_INVALID')
    expect(code(() => checkRecordedAt('2026-12-31T00:00:00.000Z', now, '2027-01-01T00:00:00.000Z'))).toBe('CLOCK_INVALID')
  })
})

describe('cash duplicate warning (FR-017a)', () => {
  const prior = e({ type: 'CONTRIBUTION', amount: 55_000, userId: 'c', cycleNumber: 1, paymentId: 'p1', paymentMethod: 'CASH', recordedBy: 't1', recordedAt: '2027-01-02T10:00:00.000Z' })
  const p = { userId: 'c', cycle: 1, amount: 55_000, recordedBy: 't2', recordedAt: '2027-01-02T10:05:00.000Z' }
  it('warns for the other treasurer within 10 minutes', () => {
    expect(possibleCashDuplicate([prior], p)).toBe(true)
  })
  it('no warning for same treasurer, later time, or different amount', () => {
    expect(possibleCashDuplicate([prior], { ...p, recordedBy: 't1' })).toBe(false)
    expect(possibleCashDuplicate([prior], { ...p, recordedAt: '2027-01-02T10:30:00.000Z' })).toBe(false)
    expect(possibleCashDuplicate([prior], { ...p, amount: 50_000 })).toBe(false)
  })
})

describe('payout lottery', () => {
  it('is deterministic for a seed and a permutation of members', () => {
    const a = drawOrder(['x', 'y', 'z', 'w'], 'seed-1')
    expect(drawOrder(['w', 'z', 'y', 'x'], 'seed-1')).toEqual(a)
    expect([...a].sort()).toEqual(['w', 'x', 'y', 'z'])
  })
})

describe('cyclesWithoutPayoutTo', () => {
  it('counts only rotations where the member did not receive the pot', () => {
    const cycles = [
      { number: 1, rotation: 1, status: 'COMPLETE', recipientUserId: 'a' },
      { number: 2, rotation: 1, status: 'COMPLETE', recipientUserId: 'b' },
      { number: 3, rotation: 2, status: 'COMPLETE', recipientUserId: 'b' },
      { number: 4, rotation: 2, status: 'OPEN', recipientUserId: 'a' },
    ]
    expect(cyclesWithoutPayoutTo(cycles, 'a')).toEqual([3, 4])
    expect(cyclesWithoutPayoutTo(cycles, 'c')).toEqual([1, 2, 3, 4])
  })
})

describe('votes (FR-004a)', () => {
  it('passes early once yes > half of eligible', () => {
    expect(decide(6, 0, 10)).toBe('PASSED')
    expect(decide(2, 0, 3)).toBe('PASSED')
    expect(votesNeeded(10)).toBe(6)
    expect(votesNeeded(3)).toBe(2)
  })
  it('fails early once a majority is out of reach; a tie fails', () => {
    expect(decide(0, 5, 10)).toBe('REJECTED')
    expect(decide(5, 5, 10)).toBe('REJECTED')
    expect(decide(1, 2, 3)).toBe('REJECTED')
  })
  it('stays open while undecided (non-voters only count as no at the deadline)', () => {
    expect(decide(5, 4, 10)).toBe('OPEN')
    expect(decide(0, 0, 3)).toBe('OPEN')
  })
  it('eligible = ACTIVE + EXITING', () => {
    const roster: Member[] = [...members, { userId: 'w', role: 'MEMBER', status: 'WAITING' }, { userId: 'x', role: 'MEMBER', status: 'EXITED' }, { userId: 'y', role: 'MEMBER', status: 'EXITING' }]
    expect(eligibleAt(roster)).toEqual(['a', 'b', 'c', 'y'])
  })
  it('validates proposal payloads', () => {
    expect(proposalError('WELFARE_OUT', { amount: 30_000, reason: 'funeral', userId: 'b' }, members)).toBeNull()
    expect(proposalError('WELFARE_OUT', { amount: 30_000 }, members)).toBe('reason')
    expect(proposalError('WELFARE_COVER', { amount: 10_000, userId: 'zz' }, members)).toBe('member')
    expect(proposalError('ROLE_CHANGE', { userId: 'a', role: 'MEMBER' }, members)).toBe('TREASURER_LIMIT')
    expect(proposalError('ROLE_CHANGE', { userId: 'b', role: 'TREASURER' }, members)).toBeNull()
    expect(proposalError('INVESTED_PERCENT', { investedPercent: 20 }, members)).toBeNull()
    expect(proposalError('INVESTED_PERCENT', { investedPercent: 120 }, members)).toBe('investedPercent')
    expect(proposalError('RULE_CHANGE', { lateFine: 2_000, welfareLevy: 3_000 }, members)).toBeNull()
    expect(proposalError('RULE_CHANGE', { payoutOrder: [] }, members)).toBe('fields')
    expect(proposalError('RULE_CHANGE', { signatoriesRequired: 5 }, members)).toBe('signatoriesRequired')
  })
  it('a passed proposal is used once by a live entry', () => {
    const used = e({ type: 'WELFARE_OUT', amount: 30_000, refId: 'p1' })
    expect(proposalUsed([used], 'p1')).toBe(true)
    expect(proposalUsed([used, e({ type: 'REVERSAL', amount: 30_000, reversesId: used.id })], 'p1')).toBe(false)
  })
})

describe('gates (FR-009, FR-010, FR-012)', () => {
  it('invested percentage unlocks after 12 calendar months', () => {
    expect(isYearOld('2026-01-31T00:00:00.000Z', new Date('2027-01-30T23:59:00.000Z'))).toBe(false)
    expect(isYearOld('2026-01-31T00:00:00.000Z', new Date('2027-01-31T00:00:00.000Z'))).toBe(true)
  })
  it('unit trust needs a completed rotation, a treasurer and enough signatories', () => {
    expect(utLockReason(0, members, 2)).toBe('ROTATION')
    expect(utLockReason(1, members, 2)).toBeNull()
    expect(utLockReason(1, members, 3)).toBe('SIGNATORIES')
    expect(utLockReason(1, members.filter((m) => m.role !== 'TREASURER'), 2)).toBe('TREASURER')
  })
  it('withdrawals need N distinct signatories', () => {
    const once = [{ signatoryUserId: 'b' }, { signatoryUserId: 'b' }]
    expect(approvalsCount(once)).toBe(1)
    expect(withdrawalApproved(once, 2)).toBe(false)
    expect(withdrawalApproved([...once, { signatoryUserId: 'c' }], 2)).toBe(true)
  })
  it('a welfare cover is limited to the member\'s shortfall', () => {
    const paid = [e({ type: 'CONTRIBUTION', amount: 30_000, userId: 'c', cycleNumber: 2 })]
    expect(shortfall(paid, 'c', 2, 50_000)).toBe(20_000)
    expect(shortfall([...paid, e({ type: 'WELFARE_COVER', amount: 20_000, userId: 'c', cycleNumber: 2 })], 'c', 2, 50_000)).toBe(0)
  })
})

describe('emergencies and members without the app', () => {
  it('a short payout needs a cycle and a reason', () => {
    expect(proposalError('SHORT_PAYOUT', { cycle: 3, reason: 'Okello left after a funeral' }, [])).toBeNull()
    expect(proposalError('SHORT_PAYOUT', { cycle: 3 }, [])).toBe('reason')
    expect(proposalError('SHORT_PAYOUT', { reason: 'x' }, [])).toBe('cycle')
  })

  it("counts what the recipient's payout covers of their own dues, not reversed ones", () => {
    const e = [
      { id: 'a#1', type: 'CONTRIBUTION', amount: 50_000, userId: 'u', cycleNumber: 2, paymentId: 'a', paymentMethod: OFFSET },
      { id: 'a#2', type: 'LEVY', amount: 5_000, userId: 'u', cycleNumber: 2, paymentId: 'a', paymentMethod: OFFSET },
      { id: 'b#1', type: 'CONTRIBUTION', amount: 50_000, userId: 'u', cycleNumber: 1, paymentId: 'b', paymentMethod: OFFSET },
      { id: 'c#1', type: 'CONTRIBUTION', amount: 50_000, userId: 'v', cycleNumber: 2, paymentId: 'c', paymentMethod: 'CASH' },
    ] as Entry[]
    expect(offsetThisCycle(e, 'u', 2)).toBe(55_000)
    expect(offsetThisCycle([...e, { id: 'r', type: 'REVERSAL', amount: 50_000, reversesId: 'a' } as Entry], 'u', 2)).toBe(0)
  })
})

describe('savings and loans', () => {
  const loan = (p: Partial<LoanLike> = {}): LoanLike => ({
    id: 'l1', borrowerUserId: 'a', principal: 100_000, termMonths: 6, interestRateBp: 500, interestOnly: false,
    status: 'ACTIVE', borrowerFloat: 10_000, startsAt: '2027-01-01T00:00:00.000Z', dueAt: '2027-07-01T00:00:00.000Z', ...p,
  })
  const seconder = (p: Partial<SeconderLike> = {}): SeconderLike => ({ loanId: 'l1', userId: 'b', amount: 45_000, status: 'APPROVED', ...p })

  it('simple interest: 5% a month on 100,000 for 6 months = 30,000', () => {
    expect(loanMonthlyInterest(100_000, 500)).toBe(5_000)
    expect(loanInterestTotal(100_000, 500, 6)).toBe(30_000)
    expect(loanFloat(100_000)).toBe(10_000)
    expect(loanFloat(55_001)).toBe(5_501) // ceil 10%
    expect(loanSecondersNeeded(100_000)).toBe(90_000)
  })

  it('balances: deposits + interest shares - withdrawals - seized savings', () => {
    const entries = [
      e({ type: 'SAVINGS_DEPOSIT', amount: 100_000, userId: 'a' }),
      e({ type: 'SAVINGS_INTEREST', amount: 5_000, userId: 'a' }),
      e({ type: 'SAVINGS_WITHDRAWAL', amount: 20_000, userId: 'a' }),
      e({ type: 'SAVINGS_SEIZED', amount: 10_000, userId: 'a' }),
      e({ type: 'SAVINGS_INTEREST', amount: 2_000, userId: 'b' }),
    ]
    expect(savingsBalance(entries, 'a')).toBe(75_000)
    expect(savingsBalance(entries, 'b')).toBe(2_000)
    expect(interestEarned(entries, 'a')).toBe(5_000)
    expect(interestEarned(entries, 'b')).toBe(2_000)
    expect(interestEarned(entries)).toBe(7_000)
  })

  it('pool cash: deposits and loan interest in, withdrawals and loans out, principal back in', () => {
    const entries = [
      e({ type: 'SAVINGS_DEPOSIT', amount: 200_000, userId: 'a' }),
      e({ type: 'SAVINGS_DEPOSIT', amount: 100_000, userId: 'b' }),
      e({ type: 'LOAN_DISBURSED', amount: 150_000, userId: 'a', refId: 'l1' }),
      e({ type: 'LOAN_INTEREST', amount: 7_500, userId: 'a', refId: 'l1' }),
      e({ type: 'SAVINGS_INTEREST', amount: 7_500, userId: 'b', refId: 'l1' }),
      e({ type: 'LOAN_PRINCIPAL', amount: 50_000, userId: 'a', refId: 'l1' }),
      e({ type: 'SAVINGS_WITHDRAWAL', amount: 20_000, userId: 'b' }),
    ]
    expect(savingsPool(entries)).toBe(200_000 + 100_000 - 150_000 + 7_500 + 50_000 - 20_000)
  })

  it('pledges lock savings; free savings never exceeds the pool cash', () => {
    const loans = [loan()]
    const seconders = [seconder()]
    const entries = [
      e({ type: 'SAVINGS_DEPOSIT', amount: 100_000, userId: 'a' }),
      e({ type: 'SAVINGS_DEPOSIT', amount: 45_000, userId: 'b' }),
      e({ type: 'LOAN_DISBURSED', amount: 100_000, userId: 'a', refId: 'l1' }),
    ]
    expect(pledgedSavings(loans, seconders, 'a')).toBe(10_000)
    expect(pledgedSavings(loans, seconders, 'b')).toBe(45_000)
    expect(savingsBalance(entries, 'a')).toBe(100_000)
    expect(freeSavings(entries, loans, seconders, 'a')).toBe(45_000) // balance 100k - float 10k, pool 45k
    expect(freeSavings(entries, loans, seconders, 'b')).toBe(0) // all pledged
    expect(pledgedSavings([loan({ status: 'CLOSED' })], seconders, 'b')).toBe(0)
  })

  it('interest is shared by balance ratios with no lost cents', () => {
    const shares = allocateInterest(10_000, [
      { userId: 'a', balance: 100_000 },
      { userId: 'b', balance: 50_000 },
      { userId: 'c', balance: 0 },
    ])
    expect(shares.reduce((s, x) => s + x.amount, 0)).toBe(10_000)
    expect(shares).toEqual([{ userId: 'a', amount: 6_667 }, { userId: 'b', amount: 3_333 }])
  })

  it('loan totals, closure and overdue', () => {
    const l = loan()
    const entries = [
      e({ type: 'LOAN_INTEREST', amount: 5_000, refId: 'l1' }),
      e({ type: 'LOAN_PRINCIPAL', amount: 40_000, refId: 'l1' }),
      e({ type: 'LOAN_PRINCIPAL', amount: 5_000, refId: 'l1', recordedAt: '2027-02-01T00:00:00.000Z' }),
    ]
    const t = loanTotals(l, entries)
    expect(t).toMatchObject({ monthlyInterest: 5_000, interest: 30_000, principalPaid: 45_000, interestPaid: 5_000, outstandingPrincipal: 55_000, outstandingInterest: 25_000, outstanding: 80_000 })
    expect(loanOverdue(l, new Date('2027-06-30T00:00:00.000Z'))).toBe(false)
    expect(loanOverdue(l, new Date('2027-07-02T00:00:00.000Z'))).toBe(true)
    expect(loanOverdue({ ...l, status: 'CLOSED' }, new Date('2027-08-02T00:00:00.000Z'))).toBe(false)
  })

  it('default: borrower float first, then seconders pro-rata to their pledges', () => {
    const l = loan()
    const seconders = [
      seconder({ userId: 'b', amount: 30_000 }),
      seconder({ userId: 'c', amount: 60_000 }),
    ]
    expect(defaultSeizures(l, seconders, 100_000)).toEqual({
      seizures: [
        { userId: 'a', amount: 10_000 },
        { userId: 'b', amount: 30_000 },
        { userId: 'c', amount: 60_000 },
      ],
      unseized: 0,
    })
    const partial = defaultSeizures(l, seconders, 55_000)
    expect(partial.seizures).toEqual([
      { userId: 'a', amount: 10_000 },
      { userId: 'b', amount: 15_000 },
      { userId: 'c', amount: 30_000 },
    ])
    expect(partial.unseized).toBe(0)
    expect(defaultSeizures(l, seconders, 20_000).seizures).toEqual([{ userId: 'a', amount: 10_000 }, { userId: 'b', amount: 3_333 }, { userId: 'c', amount: 6_667 }])
  })
})

describe('cycle dates and frequencies', () => {
  it('supports daily deposits: a one-day cycle with a same-day or next-day deadline', () => {
    const start = new Date('2027-01-01T08:00:00.000Z')
    expect(cycleDates(start, 'DAILY', 0)).toEqual({ deadline: start.toISOString(), nextStart: '2027-01-02T08:00:00.000Z' })
    expect(cycleDates(start, 'DAILY', 7).deadline).toBe('2027-01-02T08:00:00.000Z')
    expect(proposalError('RULE_CHANGE', { frequency: 'DAILY' }, members)).toBeNull()
  })
})

describe('readmission, swaps and rounds', () => {
  it('readmits: someone leaving stays, someone who left waits for the next round', () => {
    expect(readmitStatus('EXITING')).toBe('ACTIVE')
    expect(readmitStatus('EXITED')).toBe('WAITING')
    expect(readmitStatus('ACTIVE')).toBeNull()
  })

  it('swaps two turns and leaves the rest of the order alone', () => {
    expect(swapOrder(['a', 'b', 'c', 'd'], 'b', 'd')).toEqual(['a', 'd', 'c', 'b'])
  })

  it('counts a group as started between rounds too', () => {
    expect(hasStarted({ currentCycle: null, rotationsCompleted: 0 })).toBe(false)
    expect(hasStarted({ currentCycle: 3, rotationsCompleted: 0 })).toBe(true)
    expect(hasStarted({ currentCycle: null, rotationsCompleted: 1 })).toBe(true)
  })
})
