import { expect, test } from 'vitest'
import { cycleStats, heldOverTime, memberTotals } from '../src/lib/stats'
import type { Entry } from '../src/server/rules'

const e = (id: string, type: Entry['type'], amount: number, userId: string | null, cycleNumber: number | null, day: string, extra: Partial<Entry> = {}): Entry =>
  ({ id, type, amount, userId, cycleNumber, recordedAt: `2026-${day}T10:00:00Z`, ...extra })

const entries: Entry[] = [
  e('1', 'CONTRIBUTION', 10000, 'a', 1, '01-02'),
  e('2', 'CONTRIBUTION', 4000, 'b', 1, '01-03'),
  e('3', 'LEVY', 1000, 'b', 1, '01-03'),
  e('4', 'CONTRIBUTION', 6000, 'b', 1, '01-04'),
  e('5', 'PAYOUT', 20000, null, 1, '01-05'),
  e('6', 'CONTRIBUTION', 10000, 'a', 2, '02-02'),
  e('7', 'CONTRIBUTION', 9999, 'b', 2, '02-02'),
  e('8', 'REVERSAL', 0, null, null, '02-03', { reversesId: '7' }),
  e('9', 'FINE', 500, 'b', 2, '02-10'),
]
const cycles = [
  { number: 2, startsAt: '2026-02-01', deadline: '2026-02-08', recipientUserId: 'b' },
  { number: 1, startsAt: '2026-01-01', deadline: '2026-01-08', recipientUserId: 'a' },
]
const members = [{ userId: 'a', status: 'ACTIVE', joinedCycle: 1 }, { userId: 'b', status: 'ACTIVE', joinedCycle: 1 }, { userId: 'w', status: 'WAITING', joinedCycle: 2 }]

test('per-cycle totals: sorted, reversals ignored, waiting members not due', () => {
  expect(cycleStats(cycles, members, entries, 10000)).toMatchObject([
    { number: 1, collected: 20000, expected: 20000, paidCount: 2, dueCount: 2, fines: 0 },
    { number: 2, collected: 10000, expected: 20000, paidCount: 1, dueCount: 2, fines: 500 },
  ])
})

test('money held over time: in minus out, one point per day', () => {
  expect(heldOverTime(entries).map((p) => p.value)).toEqual([10000, 15000, 21000, 1000, 11000])
})

test('member totals', () => {
  expect(memberTotals(entries, 'b')).toMatchObject({ saved: 10000, levies: 1000, finesPaid: 0, interest: 0 })
  expect(memberTotals([...entries, e('10', 'SAVINGS_INTEREST', 500, 'b', null, '02-11')], 'b')).toMatchObject({ interest: 500 })
})

test('payout turn: received, or expected from the order', async () => {
  const { payoutTurn } = await import('../src/lib/stats')
  const cs = cycles.map((c) => ({ ...c, rotation: 1 }))
  expect(payoutTurn('a', ['a', 'b'], cs, entries, 'MONTHLY')).toMatchObject({ received: { cycle: 1, amount: 20000 }, position: 1, of: 2 })
  expect(payoutTurn('b', ['a', 'b'], cs, entries, 'MONTHLY')).toMatchObject({ received: undefined, current: true, position: 2, expectedCycle: 2 })
})
