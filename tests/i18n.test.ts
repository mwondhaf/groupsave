import { describe, expect, it } from 'vitest'
import { formatMoney, missingKeys, setCurrency, t } from '../src/i18n'

describe('i18n (FR-020, FR-021)', () => {
  it("uses the group's currency in amounts and labels", () => {
    setCurrency('KES')
    expect(formatMoney(1_500)).toBe('KES 1,500')
    expect(t('form.contribution')).toBe('Contribution (KES)')
    setCurrency(undefined)
    expect(formatMoney(1_500)).toBe('UGX 1,500')
  })

  it('formats whole UGX with separators', () => {
    expect(formatMoney(50_000)).toBe('UGX 50,000')
  })
  it('Luganda falls back to English, never a key', () => {
    expect(t('reg.paidInFull', {}, 'lg')).toBe('Paid in full')
    expect(t('share.owes', { name: 'Akello', amount: 'UGX 5,000' }, 'lg')).toBe('❌ Akello owes UGX 5,000')
  })
  it('reports untranslated Luganda keys without failing', () => {
    console.info(`Luganda: ${missingKeys('lg').length} strings awaiting translation`)
    expect(Array.isArray(missingKeys('lg'))).toBe(true)
  })
})
