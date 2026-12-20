// Savings and loan actions on SQLite with the real migrations: deposits, seconders, interest shares and default.
import { beforeEach, describe, expect, it } from 'vitest'
import { actions } from '../src/server/actions.server'
import { allocateInterest, loanTotals, paidThisCycle, pot, savingsBalance, savingsPool } from '../src/server/rules'
import { sqlite } from './d1-stub'

const G = 'group-savings-1'
const A = { sub: 'user-a-0001', email: 'a@example.test' }
const B = { sub: 'user-b-0002', email: 'b@example.test' }
const C = { sub: 'user-c-0003', email: 'c@example.test' }
const id = () => crypto.randomUUID()
const now = () => new Date().toISOString()

beforeEach(() => {
  sqlite.exec(`DELETE FROM loan_seconder; DELETE FROM savings_loan; DELETE FROM ledger_entry; DELETE FROM group_write;
    DELETE FROM cycle; DELETE FROM membership; DELETE FROM constitution_version; DELETE FROM savings_group; DELETE FROM txn_ref; DELETE FROM "user"`)
  for (const u of [A, B, C]) {
    sqlite.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)').run(u.sub, u.email, u.email, now(), now())
  }
  sqlite.prepare(`INSERT INTO savings_group (group_id, name, currency, phase, started_at, constitution_version, rotation, rotations_completed)
    VALUES (?, 'Savings group', 'UGX', 'FOUNDATION', '2020-01-01T00:00:00.000Z', 1, 1, 0)`).run(G)
  sqlite.prepare(`INSERT INTO constitution_version (group_id, version, contribution_amount, frequency, deadline_day_offset, late_fine, welfare_levy, signatories_required, effective_from_cycle)
    VALUES (?, 1, 50000, 'MONTHLY', 7, 0, 0, 2, 1)`).run(G)
  const add = (u: { sub: string; email: string }, name: string, role: string) =>
    sqlite.prepare(`INSERT INTO membership (group_id, user_id, display_name, email, role, status, joined_cycle) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 1)`)
      .run(G, u.sub, name, u.email, role)
  add(A, 'Alice', 'TREASURER')
  add(B, 'Bob', 'SIGNATORY')
  add(C, 'Cara', 'MEMBER')
})

async function deposit(userId: string, amount: number) {
  return actions.recordSavings({ id: id(), groupId: G, type: 'SAVINGS_DEPOSIT', userId, amount, paymentMethod: 'CASH', recordedAt: now() }, A)
}
async function loanRequest(amount = 100_000, termMonths = 6, rateBp = 500) {
  return actions.requestLoan({
    groupId: G, amount, termMonths, interestRateBp: rateBp, interestOnly: true,
    seconders: [{ userId: B.sub, amount: 45_000 }, { userId: C.sub, amount: 45_000 }],
  }, A)
}

describe('savings and loan actions', () => {
  it('deposits, requests with seconders, lends, shares interest and takes a default from float and seconders', async () => {
    await deposit(A.sub, 100_000)
    await deposit(B.sub, 60_000)
    await deposit(C.sub, 50_000)
    let reg = await actions.getRegister({ groupId: G }, A)
    expect(savingsPool(reg.entries)).toBe(210_000)
    expect(savingsBalance(reg.entries, A.sub)).toBe(100_000)

    const { loan } = await loanRequest()
    expect(loan).toMatchObject({ status: 'PENDING', borrowerFloat: 10_000, principal: 100_000 })
    reg = await actions.getRegister({ groupId: G }, A)
    expect(reg.loans).toHaveLength(1)
    expect(reg.loanSeconders.map((s) => s.status)).toEqual(['PENDING', 'PENDING'])

    // A seconder cannot withdraw the savings they pledged while the loan is open.
    await expect(actions.recordSavings({ id: id(), groupId: G, type: 'SAVINGS_WITHDRAWAL', userId: C.sub, amount: 10_000, paymentMethod: 'CASH', recordedAt: now() }, A))
      .rejects.toMatchObject({ code: 'OVERPAYMENT' })

    await actions.answerLoanSeconder({ groupId: G, loanId: loan.id, approve: true }, B)
    await actions.answerLoanSeconder({ groupId: G, loanId: loan.id, approve: true }, C)
    reg = await actions.getRegister({ groupId: G }, A)
    expect(reg.loans[0]!.status).toBe('APPROVED')

    await actions.disburseLoan({ id: id(), groupId: G, loanId: loan.id, paymentMethod: 'CASH', recordedAt: now() }, A)
    reg = await actions.getRegister({ groupId: G }, A)
    expect(reg.loans[0]!.status).toBe('ACTIVE')
    expect(savingsPool(reg.entries)).toBe(110_000)

    // Interest only: 5,000 is shared by savings balances; the principal stays outstanding.
    const payId = id()
    await actions.recordLoanPayment({ id: payId, groupId: G, loanId: loan.id, amount: 5_000, interestOnly: true, paymentMethod: 'CASH', recordedAt: now() }, A)
    reg = await actions.getRegister({ groupId: G }, A)
    const active = reg.loans[0]!
    const totals = loanTotals(active, reg.entries)
    expect(totals.outstandingInterest).toBe(25_000)
    expect(totals.outstandingPrincipal).toBe(100_000)
    const interestEntries = reg.entries.filter((e) => e.type === 'SAVINGS_INTEREST')
    expect(interestEntries.reduce((s, e) => s + e.amount, 0)).toBe(5_000)
    expect(allocateInterest(5_000, [
      { userId: A.sub, balance: 100_000 }, { userId: B.sub, balance: 60_000 }, { userId: C.sub, balance: 50_000 },
    ]).reduce((s, x) => s + x.amount, 0)).toBe(5_000)

    // A normal payment clears the remaining interest, then reduces principal.
    await actions.recordLoanPayment({ id: id(), groupId: G, loanId: loan.id, amount: 30_000, interestOnly: false, paymentMethod: 'CASH', recordedAt: now() }, A)
    reg = await actions.getRegister({ groupId: G }, A)
    const afterPay = loanTotals(reg.loans[0]!, reg.entries)
    expect(afterPay.outstandingInterest).toBe(0)
    expect(afterPay.outstandingPrincipal).toBe(95_000)

    // Overdue default: 10,000 float first, then 42,500 from each seconder.
    sqlite.prepare('UPDATE savings_loan SET due_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', loan.id)
    const before = Object.fromEntries([A, B, C].map((u) => [u.sub, savingsBalance(reg.entries, u.sub)]))
    await actions.defaultLoan({ id: id(), groupId: G, loanId: loan.id, recordedAt: now() }, A)
    reg = await actions.getRegister({ groupId: G }, A)
    expect(reg.loans[0]!.status).toBe('DEFAULTED')
    expect(savingsBalance(reg.entries, A.sub)).toBe(before[A.sub]! - 10_000)
    expect(savingsBalance(reg.entries, B.sub)).toBe(before[B.sub]! - 42_500)
    expect(savingsBalance(reg.entries, C.sub)).toBe(before[C.sub]! - 42_500)
  })

  it('rejects a loan without enough seconders or float', async () => {
    await deposit(A.sub, 100_000)
    await deposit(B.sub, 10_000)
    await expect(loanRequest()).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('moves the owner\'s own savings to their contribution, but nobody else\'s', async () => {
    await deposit(A.sub, 100_000)
    sqlite.prepare('UPDATE savings_group SET current_cycle = 1 WHERE group_id = ?').run(G)
    sqlite.prepare(`INSERT INTO cycle (group_id, number, rotation, starts_at, deadline, recipient_user_id, status)
      VALUES (?, 1, 1, ?, ?, ?, 'OPEN')`).run(G, now(), new Date(Date.now() + 86_400_000).toISOString(), B.sub)
    await actions.useSavingsForContribution({ groupId: G, amount: 30_000, recordedAt: now() }, A)
    const reg = await actions.getRegister({ groupId: G }, A)
    expect(savingsBalance(reg.entries, A.sub)).toBe(70_000)
    expect(paidThisCycle(reg.entries, A.sub, 1)).toBe(30_000)
    expect(pot(reg.entries, 1)).toBe(30_000)
    expect(reg.entries.some((e) => e.type === 'SAVINGS_TO_CONTRIBUTION' && e.amount === 30_000)).toBe(true)
    await expect(actions.useSavingsForContribution({ groupId: G, userId: B.sub, amount: 10_000, recordedAt: now() }, A))
      .rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('edits setup rules and currency before the start, and locks them once started or used', async () => {
    const rules = {
      contributionAmount: 60_000, frequency: 'WEEKLY', deadlineDayOffset: 5, lateFine: 1_000,
      welfareLevy: 2_000, signatoriesRequired: 3, exitRules: 'Save weekly.',
    }
    await actions.updateRules({ groupId: G, ...rules }, A)
    let reg = await actions.getRegister({ groupId: G }, A)
    expect(reg.constitution).toMatchObject({ ...rules, version: 2 })
    expect(reg.group.constitutionVersion).toBe(2)

    await actions.setCurrency({ groupId: G, currency: 'KES' }, A)
    reg = await actions.getRegister({ groupId: G }, A)
    expect(reg.group.currency).toBe('KES')

    await deposit(A.sub, 100_000)
    await expect(actions.setCurrency({ groupId: G, currency: 'USD' }, A)).rejects.toMatchObject({ code: 'LOCKED' })

    sqlite.prepare('UPDATE savings_group SET current_cycle = 1 WHERE group_id = ?').run(G)
    await expect(actions.updateRules({ groupId: G, ...rules, contributionAmount: 70_000 }, A)).rejects.toMatchObject({ code: 'NOT_APPROVED' })
  })
})
