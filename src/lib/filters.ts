// Period and category filters shared by the register, history, savings and statement views.
// Pure functions: tested in tests/filters.test.ts.
export type Period = 'all' | 'today' | '7d' | '30d' | '90d' | '1y'
export const PERIODS: Period[] = ['all', 'today', '7d', '30d', '90d', '1y']

const DAY = 86_400_000

/** Start of the period in epoch ms, or null for all time. */
export function periodStart(period: Period, now = new Date()): number | null {
  if (period === 'all') return null
  if (period === 'today') {
    const d = new Date(now.getTime())
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }
  const days = period === '7d' ? 7 : period === '30d' ? 30 : period === '90d' ? 90 : 365
  return now.getTime() - days * DAY
}

export function inPeriod(iso: string | null | undefined, period: Period, now = new Date()): boolean {
  const start = periodStart(period, now)
  if (start == null) return true
  if (!iso) return false
  const t = Date.parse(iso)
  return !Number.isNaN(t) && t >= start
}

export type LedgerKind = 'all' | 'contributions' | 'payouts' | 'welfare' | 'unitTrust' | 'savings' | 'reversals'
export const LEDGER_KINDS: LedgerKind[] = ['all', 'contributions', 'payouts', 'welfare', 'unitTrust', 'savings', 'reversals']

const KIND_TYPES: Record<Exclude<LedgerKind, 'all'>, string[]> = {
  contributions: ['CONTRIBUTION', 'LEVY', 'FINE', 'FINE_PAYMENT'],
  payouts: ['PAYOUT', 'REFUND'],
  welfare: ['WELFARE_COVER', 'COVER_REPAYMENT', 'WELFARE_OUT'],
  unitTrust: ['UT_DEPOSIT', 'UT_WITHDRAWAL', 'UT_VALUATION'],
  savings: ['SAVINGS_DEPOSIT', 'SAVINGS_WITHDRAWAL', 'SAVINGS_INTEREST', 'SAVINGS_SEIZED', 'SAVINGS_TO_CONTRIBUTION', 'LOAN_DISBURSED', 'LOAN_PRINCIPAL', 'LOAN_INTEREST'],
  reversals: ['REVERSAL'],
}

export const inLedgerKind = (type: string, kind: LedgerKind): boolean =>
  kind === 'all' || KIND_TYPES[kind].includes(type)

export type ActivityKind = 'all' | 'savings' | 'loans' | 'interest'
export const ACTIVITY_KINDS: ActivityKind[] = ['all', 'savings', 'loans', 'interest']

const ACTIVITY_TYPES: Record<Exclude<ActivityKind, 'all'>, string[]> = {
  savings: ['SAVINGS_DEPOSIT', 'SAVINGS_WITHDRAWAL', 'SAVINGS_SEIZED', 'SAVINGS_TO_CONTRIBUTION'],
  loans: ['LOAN_DISBURSED', 'LOAN_PRINCIPAL', 'LOAN_INTEREST'],
  interest: ['SAVINGS_INTEREST'],
}

export const inActivityKind = (type: string, kind: ActivityKind): boolean =>
  kind === 'all' || ACTIVITY_TYPES[kind].includes(type)
