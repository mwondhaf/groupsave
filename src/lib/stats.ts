// Read-only views over the register for the history page, the charts and member statements.
// Pure functions: tested in tests/stats.test.ts.
import { live, type Entry } from '../server/rules'

interface CycleIn { number: number; startsAt: string; deadline: string; recipientUserId: string; rotation?: number }
interface MemberIn { userId: string; status: string; joinedCycle?: number | null }

/** Money a member put toward a cycle's contribution: own payments, invested share, and welfare cover. */
const COUNTS = (e: Entry) => e.type === 'CONTRIBUTION' || e.type === 'WELFARE_COVER' || (e.type === 'UT_DEPOSIT' && e.source === 'CONTRIBUTION')

export interface CycleStat {
  number: number
  startsAt: string
  deadline: string
  recipientUserId: string
  collected: number
  expected: number
  paidCount: number
  dueCount: number
  fines: number
}

/** paid[userId][cycle] = amount counted toward that cycle's contribution. */
export function paidGrid(entries: Entry[]): Map<string, Map<number, number>> {
  const grid = new Map<string, Map<number, number>>()
  for (const e of live(entries)) {
    if (!e.userId || e.cycleNumber == null || !COUNTS(e)) continue
    const row = grid.get(e.userId) ?? new Map<number, number>()
    row.set(e.cycleNumber, (row.get(e.cycleNumber) ?? 0) + e.amount)
    grid.set(e.userId, row)
  }
  return grid
}

// ponytail: who was due in a past cycle is inferred (joined by then, and still in or paid that cycle);
// membership history per cycle isn't stored. Add an exit cycle to membership if this misleads.
export const wasDue = (m: MemberIn, cycle: number, paid: number) =>
  (m.joinedCycle ?? 1) <= cycle && m.status !== 'WAITING' && (m.status !== 'EXITED' || paid > 0)

export function cycleStats(cycles: CycleIn[], members: MemberIn[], entries: Entry[], contributionAmount: number): CycleStat[] {
  const grid = paidGrid(entries)
  const fines = live(entries).filter((e) => e.type === 'FINE')
  return [...cycles].sort((a, b) => a.number - b.number).map((c) => {
    const due = members.filter((m) => wasDue(m, c.number, grid.get(m.userId)?.get(c.number) ?? 0))
    const paid = due.map((m) => grid.get(m.userId)?.get(c.number) ?? 0)
    return {
      number: c.number, startsAt: c.startsAt, deadline: c.deadline, recipientUserId: c.recipientUserId,
      collected: paid.reduce((s, x) => s + x, 0),
      expected: due.length * contributionAmount,
      paidCount: paid.filter((x) => x >= contributionAmount).length,
      dueCount: due.length,
      fines: fines.filter((e) => e.cycleNumber === c.number).reduce((s, e) => s + e.amount, 0),
    }
  })
}

/** Money the group holds (cash + investments at cost) after each day with activity. */
export function heldOverTime(entries: Entry[]): { at: string; value: number }[] {
  const IN = ['CONTRIBUTION', 'LEVY', 'FINE_PAYMENT', 'COVER_REPAYMENT']
  const OUT = ['PAYOUT', 'WELFARE_OUT', 'REFUND']
  const byDay = new Map<string, number>()
  for (const e of [...live(entries)].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))) {
    const sign = IN.includes(e.type) ? 1 : OUT.includes(e.type) ? -1 : 0
    if (!sign) continue // fines owed, covers, unit-trust moves and valuations don't change what the group holds
    const day = e.recordedAt.slice(0, 10)
    byDay.set(day, (byDay.get(day) ?? 0) + sign * e.amount)
  }
  let total = 0
  return [...byDay].map(([at, delta]) => ({ at, value: (total += delta) }))
}

/** Everything one member has put in and taken out. */
export function memberTotals(entries: Entry[], userId: string) {
  const mine = live(entries).filter((e) => e.userId === userId)
  const sum = (...types: string[]) => mine.filter((e) => types.includes(e.type)).reduce((s, e) => s + e.amount, 0)
  return {
    saved: mine.filter(COUNTS).reduce((s, e) => s + e.amount, 0) - sum('WELFARE_COVER'),
    covered: sum('WELFARE_COVER'),
    levies: sum('LEVY'),
    finesPaid: sum('FINE_PAYMENT'),
    refunds: sum('REFUND'),
    interest: sum('SAVINGS_INTEREST'),
  }
}

/** A member's payout turn in the current rotation: already paid out, or when it should come. */
export function payoutTurn(userId: string, order: string[] | null, cycles: CycleIn[], entries: Entry[], frequency: string) {
  const rotation = Math.max(0, ...cycles.map((c) => c.rotation ?? 0))
  const now = cycles.filter((c) => (c.rotation ?? 0) === rotation).sort((a, b) => a.number - b.number)
  const mine = now.find((c) => c.recipientUserId === userId)
  const paid = mine ? live(entries).filter((e) => e.type === 'PAYOUT' && e.cycleNumber === mine.number).reduce((s, e) => s + e.amount, 0) : 0
  const position = order?.indexOf(userId) ?? -1
  const first = now[0]
  const days = frequency === 'DAILY' ? 1 : frequency === 'WEEKLY' ? 7 : frequency === 'FORTNIGHTLY' ? 14 : 30 // same step as rules.cycleDates
  return {
    received: mine && paid > 0 ? { cycle: mine.number, amount: paid, at: mine.startsAt } : undefined,
    current: !!mine && paid === 0,
    position: position >= 0 ? position + 1 : undefined,
    of: order?.length,
    expectedCycle: first && position >= 0 ? first.number + position : undefined,
    expectedAt: first && position >= 0 ? new Date(Date.parse(first.startsAt) + position * days * 86_400_000).toISOString() : undefined,
  }
}
