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
  it('uses Luganda for reminders and summary messages', () => {
    expect(t('share.owes', { name: 'Akello', amount: 'UGX 5,000' }, 'lg')).toBe('❌ Akello ayinza okusasula UGX 5,000')
    expect(t('reg.paidInFull', {}, 'lg')).toBe('Asasudde byonna')
  })
  it('has every English string translated in Luganda', () => {
    expect(missingKeys('lg')).toEqual([])
  })
})
