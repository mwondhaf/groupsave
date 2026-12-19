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

export async function shareToWhatsApp(text: string): Promise<void> {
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
