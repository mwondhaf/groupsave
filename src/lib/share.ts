// WhatsApp summary (FR-019). Never includes transaction IDs or photos.
import { formatDay, formatMoney, t, type Lang } from '../i18n'

export interface SummaryMember {
  name: string
  owes: number
  /** Welfare cover still being repaid (FR-007b). */
  cover?: number
}
export interface SummaryData {
  group: string
  cycle: number
  recipient: string
  deadline: string
  members: SummaryMember[]
  pot: number
  welfare: number
}

export function buildCycleSummary(d: SummaryData, lang?: Lang): string {
  const lines = [
    t('share.header', { group: d.group, n: d.cycle }, lang),
    t('share.recipient', { name: d.recipient, deadline: formatDay(d.deadline) }, lang),
    '',
    ...d.members.map((m) =>
      m.owes > 0 ? t('share.owes', { name: m.name, amount: formatMoney(m.owes) }, lang) : t('share.paid', { name: m.name }, lang),
    ),
    ...d.members.filter((m) => (m.cover ?? 0) > 0).map((m) => t('share.cover', { name: m.name, amount: formatMoney(m.cover!) }, lang)),
    '',
    t('share.pot', { amount: formatMoney(d.pot) }, lang),
    t('share.welfare', { amount: formatMoney(d.welfare) }, lang),
  ]
  return lines.join('\n')
}

/** A reminder for one member who still owes this cycle, with the group's payment instructions. */
export function buildPaymentReminder(d: { group: string; name: string; amount: string; deadline: string; instructions?: string | null }, lang?: Lang): string {
  const text = t('share.reminder', { name: d.name, group: d.group, amount: d.amount, deadline: d.deadline }, lang)
  return d.instructions ? `${text}\n\n${t('pay.howTitle', {}, lang)}:\n${d.instructions}` : text
}

/** Turn a local phone number into the international digits wa.me expects (Uganda-first: 07… → 2567…). */
export function whatsappNumber(phone: string): string | null {
  let digits = phone.replace(/\D/g, '')
  if (!digits) return null
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('0')) digits = `256${digits.slice(1)}`
  return digits
}

export async function shareToWhatsApp(text: string, phone?: string | null): Promise<void> {
  const number = phone ? whatsappNumber(phone) : null
  if (number) {
    window.open(`https://wa.me/${number}?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
    return
  }
  if (navigator.share) {
    try {
      await navigator.share({ text })
      return
    } catch (err) {
      if ((err as Error).name === 'AbortError') return // user closed the share sheet
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
}
