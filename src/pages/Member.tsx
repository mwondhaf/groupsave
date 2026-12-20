// One member's statement: what they have saved, what they owe, their payout turn, and every cycle.
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Bars } from '@/components/charts'
import { useState } from 'react'
import { useRegister } from '../api'
import { live, owes, owesTotal } from '../server/rules'
import { cycleStats, memberTotals, paidGrid, payoutTurn, wasDue } from '../lib/stats'
import { inPeriod, type Period } from '../lib/filters'
import { cycleLabel, formatDate, formatMonth, formatMoney, t } from '../i18n'
import PeriodFilter from '../components/PeriodFilter'
import GroupNav from './GroupNav'

const CHARGE = new Set(['FINE']) // charged to the member, not money moved: shown muted

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')

export default function Member({ groupId, memberId, userId }: { groupId: string; memberId: string; userId: string }) {
  const { reg, error } = useRegister(groupId)
  const [activityPeriod, setActivityPeriod] = useState<Period>('all')
  if (!reg) return <p>{error ?? t('app.loading')}</p>
  const { group, constitution: c, members, cycles, entries } = reg
  const m = members.find((x) => x.userId === memberId)
  if (!m) return <main className="flex flex-col gap-6"><GroupNav groupId={groupId} /><p>{t('error.NOT_FOUND', { detail: '' })}</p></main>

  const n = group.currentCycle ?? 0
  const due = !!n && (m.status === 'ACTIVE' || m.status === 'EXITING')
  const owed = owes(entries, m.userId, n, c, due ? n - (m.joinedCycle ?? 1) + 1 : 0, due)
  const owedTotal = owesTotal(owed)
  const totals = memberTotals(entries, m.userId)
  const turn = payoutTurn(m.userId, c.payoutOrder, cycles, entries, c.frequency)
  const paid = paidGrid(entries).get(m.userId) ?? new Map<number, number>()
  const stats = cycleStats(cycles, members, entries, c.contributionAmount)
  const mine = stats.filter((s) => wasDue(m, s.number, paid.get(s.number) ?? 0))
  const received = new Set(cycles.filter((x) => x.recipientUserId === m.userId).map((x) => x.number))
  const activity = live(entries)
    .filter((e) => (e.userId === m.userId || (e.type === 'PAYOUT' && e.cycleNumber != null && received.has(e.cycleNumber))) && inPeriod(e.recordedAt, activityPeriod))
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))

  return (
    <main className="flex flex-col gap-6">
      <GroupNav groupId={groupId} />
      <div className="flex items-center gap-4">
        <Avatar className="size-14"><AvatarFallback className="bg-secondary font-serif text-xl text-secondary-foreground">{initials(m.displayName)}</AvatarFallback></Avatar>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="truncate font-serif text-3xl leading-none tracking-tight">{m.displayName}</h1>
          <span className="flex flex-wrap gap-1">
            <Badge variant="outline">{m.userId === userId ? t('me.yours') : t('me.title')}</Badge>
            {m.role !== 'MEMBER' && <Badge variant="secondary">{t(`role.${m.role}`)}</Badge>}
            {m.status !== 'ACTIVE' && <Badge variant="outline">{t(`status.${m.status}`)}</Badge>}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Stat
          label={t('me.saved')}
          value={formatMoney(totals.saved)}
          note={[totals.covered ? t('me.covered', { amount: formatMoney(totals.covered) }) : '', totals.interest ? t('me.interestEarned', { amount: formatMoney(totals.interest) }) : ''].filter(Boolean).join(' · ') || undefined}
        />
        <Stat
          label={t('me.owesNow')}
          value={owedTotal ? formatMoney(owedTotal) : t('me.nothingOwed')}
          tone={owedTotal ? 'bad' : 'good'}
          note={owedTotal ? [
            owed.contribution && t('reg.contributionOwed', { amount: formatMoney(owed.contribution) }),
            owed.levy && t('reg.levyOwed', { amount: formatMoney(owed.levy) }),
            owed.fines && t('reg.finesOwed', { amount: formatMoney(owed.fines) }),
            owed.cover && t('reg.coverOwed', { amount: formatMoney(owed.cover) }),
          ].filter(Boolean).join(' · ') : undefined}
        />
        <Stat
          label={t('me.payout')}
          value={turn.received ? t('me.received', { amount: formatMoney(turn.received.amount) }) : turn.current ? t('me.turnNow') : turn.position ? t('me.turn', { pos: turn.position, of: turn.of ?? '?' }) : '—'}
          note={turn.received ? t('me.receivedWhen', { n: turn.received.cycle, month: formatMonth(turn.received.at) })
            : turn.current && n ? t('me.receivedWhen', { n, month: formatMonth(cycles.find((x) => x.number === n)?.startsAt ?? new Date().toISOString()) })
            : turn.expectedCycle && turn.expectedAt ? t('me.turnWhen', { n: turn.expectedCycle, month: formatMonth(turn.expectedAt) })
            : !turn.position ? t('me.noTurn') : undefined}
        />
        <Stat label={t('me.other')} value={formatMoney(totals.levies + totals.finesPaid)} note={totals.refunds ? t('reg.refundDue', { amount: formatMoney(totals.refunds) }) : undefined} />
      </div>

      {mine.length > 0 && (
        <Card>
          <CardHeader>
            <CardDescription className="text-xs tracking-wide uppercase">{t('me.perCycle')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Bars
              data={mine.map((s) => ({ key: s.number, label: cycleLabel(s.startsAt, c.frequency), value: paid.get(s.number) ?? 0, current: s.number === n, detail: t('hist.cycleRow', { n: s.number, month: formatMonth(s.startsAt) }) }))}
              target={c.contributionAmount}
              targetLabel={t('hist.target')}
              format={formatMoney}
              height={96}
            />
          </CardContent>
        </Card>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="font-serif text-2xl">{t('me.months')}</h2>
        {mine.length === 0 ? (
          <Empty className="border"><EmptyHeader><EmptyDescription>{t('hist.none')}</EmptyDescription></EmptyHeader></Empty>
        ) : (
          <Card className="py-0">
            <ul className="divide-y">
              {[...mine].reverse().map((s) => {
                const p = paid.get(s.number) ?? 0
                const full = p >= c.contributionAmount
                const late = !full && new Date(s.deadline) < new Date()
                return (
                  <li key={s.number} className="flex items-center justify-between gap-3 px-4 py-3">
                    <span className="flex flex-col">
                      <span className="font-medium">{formatMonth(s.startsAt)}</span>
                      <span className="text-xs text-muted-foreground">
                        {t('hist.cycleNo', { n: s.number })}{received.has(s.number) ? ` · ${t('me.theirPayout')}` : ''}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <span className="text-right text-sm leading-tight tabular-nums">{formatMoney(p)}<br /><span className="text-xs text-muted-foreground">{t('me.of', { due: formatMoney(c.contributionAmount) })}</span></span>
                      {full ? <Badge>{t('reg.paidInFull')}</Badge> : late ? <Badge variant="destructive">{t('reg.late')}</Badge> : <Badge variant="outline">{p ? t('hist.part') : t('hist.unpaid')}</Badge>}
                    </span>
                  </li>
                )
              })}
            </ul>
          </Card>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          <h2 className="font-serif text-2xl">{t('me.activity')}</h2>
          <PeriodFilter value={activityPeriod} onChange={setActivityPeriod} />
        </div>
        {activity.length === 0 ? (
          <Empty className="border"><EmptyHeader><EmptyDescription>{t('me.noActivity')}</EmptyDescription></EmptyHeader></Empty>
        ) : (
          <Card className="py-0">
            <ul className="divide-y">
              {activity.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{t(`type.${e.type}`)}{e.cycleNumber ? ` · ${t('hist.cycleNo', { n: e.cycleNumber })}` : ''}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {formatDate(e.recordedAt)}{e.paymentMethod ? ` · ${t(`method.${e.paymentMethod}`)}` : ''}{e.transactionId ? ` · ${e.transactionId}` : ''}
                    </span>
                  </span>
                  <span className={CHARGE.has(e.type) ? 'shrink-0 tabular-nums text-muted-foreground' : 'shrink-0 font-medium tabular-nums'}>{formatMoney(e.amount)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </main>
  )
}

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'good' | 'bad' }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription className="text-xs tracking-wide uppercase">{label}</CardDescription>
        <p className={`font-serif text-2xl leading-tight tabular-nums ${tone === 'bad' ? 'text-destructive' : ''}`}>{value}</p>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </CardHeader>
    </Card>
  )
}
