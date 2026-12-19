import { describe, expect, it } from 'vitest'
import { buildCycleSummary } from '../src/lib/share'

const data = {
  group: 'Bulungi Savers', cycle: 3, recipient: 'Nakato', deadline: '2027-01-08T00:00:00.000Z',
  members: [{ name: 'Nakato', owes: 0 }, { name: 'Okello', owes: 25_000, cover: 10_000 }], pot: 75_000, welfare: 15_000,
}

describe('WhatsApp summary (FR-019)', () => {
  it('lists who paid and who owes, with pot and welfare', () => {
    const text = buildCycleSummary(data, 'en')
    expect(text).toContain('Bulungi Savers — cycle 3')
    expect(text).toContain('✅ Nakato')
    expect(text).toContain('❌ Okello owes UGX 25,000')
    expect(text).toContain('Okello is repaying a welfare cover of UGX 10,000')
    expect(text).toContain('Pot: UGX 75,000')
    expect(text).toContain('Welfare fund: UGX 15,000')
  })
  it('falls back to English for Luganda until translated', () => {
    expect(buildCycleSummary(data, 'lg')).toBe(buildCycleSummary(data, 'en'))
  })
  it('has no field for transaction ids or photos', () => {
    expect(Object.keys(data)).not.toContain('transactionId')
    expect(buildCycleSummary(data, 'en')).not.toMatch(/receipt|transaction/i)
  })
})
