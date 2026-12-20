import { describe, expect, it } from 'vitest'
import { buildCycleSummary, buildPaymentReminder, whatsappNumber } from '../src/lib/share'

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
  it('writes the summary in Luganda', () => {
    const text = buildCycleSummary(data, 'lg')
    expect(text).toContain('Bulungi Savers — omusege 3')
    expect(text).toContain('Aganya: Nakato')
    expect(text).toContain('olunaku lw\'okugginda')
  })
  it('has no field for transaction ids or photos', () => {
    expect(Object.keys(data)).not.toContain('transactionId')
    expect(buildCycleSummary(data, 'en')).not.toMatch(/receipt|transaction/i)
  })
})

describe('payment reminders', () => {
  const reminder = { group: 'Bulungi Savers', name: 'Okello', amount: 'UGX 25,000', deadline: 'Jan 8, 2027', instructions: 'MTN: 0772 000 000' }
  it('names the member, amount, deadline and how to pay', () => {
    const text = buildPaymentReminder(reminder, 'en')
    expect(text).toContain('Okello')
    expect(text).toContain('UGX 25,000')
    expect(text).toContain('Jan 8, 2027')
    expect(text).toContain('MTN: 0772 000 000')
    expect(buildPaymentReminder({ ...reminder, instructions: null }, 'en')).not.toContain('How to pay')
  })
  it('writes reminders in Luganda too', () => {
    expect(buildPaymentReminder(reminder, 'lg')).toContain('kijjukizo')
  })
  it('turns a local phone number into WhatsApp international digits', () => {
    expect(whatsappNumber('0772 000 000')).toBe('256772000000')
    expect(whatsappNumber('+256 772 000 000')).toBe('256772000000')
    expect(whatsappNumber('00256772000000')).toBe('256772000000')
    expect(whatsappNumber('no phone')).toBeNull()
  })
})
