import { describe, expect, it } from 'vitest'
import { inActivityKind, inLedgerKind, inPeriod, periodStart } from '../src/lib/filters'

const now = new Date('2027-06-15T12:00:00.000Z')

describe('period filters', () => {
  it('all time includes everything; today starts at local midnight', () => {
    expect(periodStart('all', now)).toBeNull()
    expect(inPeriod('2020-01-01T00:00:00.000Z', 'all', now)).toBe(true)
    const start = periodStart('today', now)!
    expect(inPeriod(new Date(start).toISOString(), 'today', now)).toBe(true)
    expect(inPeriod(new Date(start - 1).toISOString(), 'today', now)).toBe(false)
  })
  it('7/30/90 day windows and one year', () => {
    expect(inPeriod('2027-06-09T12:00:00.000Z', '7d', now)).toBe(true)
    expect(inPeriod('2027-06-08T11:59:59.000Z', '7d', now)).toBe(false)
    expect(inPeriod('2027-05-17T12:00:00.000Z', '30d', now)).toBe(true)
    expect(inPeriod('2027-05-16T11:59:59.000Z', '30d', now)).toBe(false)
    expect(inPeriod('2027-03-18T12:00:00.000Z', '90d', now)).toBe(true)
    expect(inPeriod('2026-06-16T12:00:00.000Z', '1y', now)).toBe(true)
    expect(inPeriod('2026-06-14T12:00:00.000Z', '1y', now)).toBe(false)
    expect(inPeriod(null, '7d', now)).toBe(false)
    expect(inPeriod('not a date', '7d', now)).toBe(false)
  })
})

describe('ledger and savings categories', () => {
  it('splits entry types into categories', () => {
    expect(inLedgerKind('CONTRIBUTION', 'contributions')).toBe(true)
    expect(inLedgerKind('PAYOUT', 'payouts')).toBe(true)
    expect(inLedgerKind('WELFARE_OUT', 'welfare')).toBe(true)
    expect(inLedgerKind('UT_DEPOSIT', 'unitTrust')).toBe(true)
    expect(inLedgerKind('LOAN_INTEREST', 'savings')).toBe(true)
    expect(inLedgerKind('REVERSAL', 'reversals')).toBe(true)
    expect(inLedgerKind('CONTRIBUTION', 'savings')).toBe(false)
    expect(inLedgerKind('CONTRIBUTION', 'all')).toBe(true)
  })
  it('splits savings activity into savings, loans and interest', () => {
    expect(inActivityKind('SAVINGS_DEPOSIT', 'savings')).toBe(true)
    expect(inActivityKind('LOAN_PRINCIPAL', 'loans')).toBe(true)
    expect(inActivityKind('SAVINGS_INTEREST', 'interest')).toBe(true)
    expect(inActivityKind('LOAN_DISBURSED', 'savings')).toBe(false)
  })
})
