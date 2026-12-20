// Month by month: what each cycle collected, how the group's money moved, and who paid when.
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Bars, StepLine } from '@/components/charts'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useRegister } from '../api'
import { cycleStats, heldOverTime, paidGrid, wasDue } from '../lib/stats'
import { inPeriod, type Period } from '../lib/filters'
import { cycleLabel, formatDay, formatMonth, formatMoney, formatMoneyShort, t } from '../i18n'
import PeriodFilter from '../components/PeriodFilter'
import GroupNav from './GroupNav'

export default function History({ groupId }: { groupId: string }) {
  const { reg, error } = useRegister(groupId)
  const [period, setPeriod] = useState<Period>('all')
  const [memberFilter, setMemberFilter] = useState('all')
  if (!reg) return <p>{error ?? t('app.loading')}</p>
  const { group, constitution: c, members, cycles, entries } = reg
  const name = (id: string) => members.find((m) => m.userId === id)?.displayName ?? '?'
  const stats = cycleStats(cycles.filter((x) => inPeriod(x.startsAt, period)), members, entries, c.contributionAmount)
  const held = heldOverTime(entries).filter((p) => inPeriod(p.at, period))
  const grid = paidGrid(entries)
  const recent = stats.slice(-12) // the grid shows the last 12 cycles; the list below has them all
  const gridMembers = memberFilter === 'all' ? members : members.filter((m) => m.userId === memberFilter)

  return (
    <main className="flex flex-col gap-6">
      <GroupNav groupId={groupId} />
      <div className="flex flex-col gap-1">
        <p className="text-xs tracking-wide text-muted-foreground uppercase">{group.name}</p>
        <h1 className="font-serif text-3xl tracking-tight">{t('hist.title')}</h1>
      </div>

      <div className="flex flex-col gap-2">
        <PeriodFilter value={period} onChange={setPeriod} />
      </div>

      {stats.length === 0 ? (
        <Empty className="border"><EmptyHeader><EmptyDescription>{period === 'all' ? t('hist.none') : t('hist.nonePeriod')}</EmptyDescription></EmptyHeader></Empty>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardDescription className="text-xs tracking-wide uppercase">{t('hist.collected')}</CardDescription>
              <CardTitle className="font-serif text-3xl font-normal tabular-nums">{formatMoney(stats.reduce((s, x) => s + x.collected, 0))}</CardTitle>
            </CardHeader>
            <CardContent>
              <Bars
                data={stats.map((s) => ({
                  key: s.number,
                  label: cycleLabel(s.startsAt, c.frequency),
                  value: s.collected,
                  current: s.number === group.currentCycle,
                  detail: `${t('hist.cycleRow', { n: s.number, month: formatMonth(s.startsAt) })} · ${t('hist.paidOf', { paid: s.paidCount, due: s.dueCount })}`,
                }))}
                target={stats[stats.length - 1]!.expected}
                targetLabel={t('hist.target')}
                format={formatMoney}
              />
            </CardContent>
          </Card>

          {held.length > 0 && (
            <Card>
              <CardHeader>
                <CardDescription className="text-xs tracking-wide uppercase">{t('hist.held')}</CardDescription>
                <CardTitle className="font-serif text-3xl font-normal tabular-nums">{formatMoney(held[held.length - 1]!.value)}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {held.length > 1 && <StepLine points={held} format={formatMoney} formatAt={formatDay} />}
                <p className="text-xs text-muted-foreground">{t('hist.heldHint')}</p>
              </CardContent>
            </Card>
          )}

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-2xl">{t('hist.grid')}</h2>
              <NativeSelect size="sm" aria-label={t('filter.member')} value={memberFilter} onChange={(e) => setMemberFilter(e.target.value)} className="w-auto">
                <NativeSelectOption value="all">{t('filter.allMembers')}</NativeSelectOption>
                {members.map((m) => <NativeSelectOption key={m.userId} value={m.userId}>{m.displayName}</NativeSelectOption>)}
              </NativeSelect>
            </div>
            <Card className="py-0">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
                      <th scope="col" className="sticky left-0 bg-card px-3 py-2 text-left font-normal">{t('hist.member')}</th>
                      {recent.map((s) => <th key={s.number} scope="col" className="px-1 py-2 text-center font-normal">{cycleLabel(s.startsAt, c.frequency)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {gridMembers.map((m) => (
                      <tr key={m.userId} className="border-t">
                        <th scope="row" className="sticky left-0 max-w-32 truncate bg-card px-3 py-2 text-left font-normal">
                          <Link to="/g/$groupId/m/$userId" params={{ groupId, userId: m.userId }} className="underline-offset-4 hover:underline">{m.displayName}</Link>
                        </th>
                        {recent.map((s) => {
                          const paid = grid.get(m.userId)?.get(s.number) ?? 0
                          const state = !wasDue(m, s.number, paid) ? 'notDue' : paid >= c.contributionAmount ? 'full' : paid > 0 ? 'part' : 'none'
                          return (
                            <td key={s.number} className="px-1 py-2 text-center">
                              <PayMark state={state} label={`${m.displayName}, ${formatMonth(s.startsAt)}: ${t(MARK[state])}${paid ? ` (${formatMoney(paid)})` : ''}`} />
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {(['full', 'part', 'none', 'notDue'] as const).map((s) => <span key={s} className="inline-flex items-center gap-1.5"><PayMark state={s} />{t(MARK[s])}</span>)}
            </p>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="font-serif text-2xl">{t('hist.cycles')}</h2>
            <Card className="py-0">
              <ul className="divide-y">
                {[...stats].reverse().map((s) => {
                  const share = s.expected ? Math.min(1, s.collected / s.expected) : 0
                  return (
                    <li key={s.number} className="flex flex-col gap-2 px-4 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">{t('hist.cycleRow', { n: s.number, month: formatMonth(s.startsAt) })}</span>
                        <span className="text-sm tabular-nums">{formatMoney(s.collected)} <span className="text-muted-foreground">/ {formatMoneyShort(s.expected)}</span></span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${Math.round(share * 100)}%`}>
                        <div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t('hist.receives', { name: name(s.recipientUserId) })} · {t('hist.paidOf', { paid: s.paidCount, due: s.dueCount })}
                        {s.fines > 0 && ` · ${t('hist.fines', { amount: formatMoney(s.fines) })}`}
                      </p>
                    </li>
                  )
                })}
              </ul>
            </Card>
          </section>
        </>
      )}
    </main>
  )
}

const MARK = { full: 'hist.full', part: 'hist.part', none: 'hist.unpaid', notDue: 'hist.notDue' } as const

/** Shape, not just colour: full disc, half disc, empty ring, dash. */
function PayMark({ state, label }: { state: 'full' | 'part' | 'none' | 'notDue'; label?: string }) {
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const }
  if (state === 'notDue') return <span {...a11y} className="inline-block h-0.5 w-2.5 rounded bg-border align-middle" />
  return (
    <svg {...a11y} viewBox="0 0 12 12" className="inline-block size-3.5 align-middle">
      <circle cx="6" cy="6" r="5" fill="none" className={state === 'none' ? 'stroke-destructive' : 'stroke-primary'} strokeWidth="1.5" />
      {state === 'full' && <circle cx="6" cy="6" r="5" className="fill-primary" />}
      {state === 'part' && <path d="M6 1a5 5 0 0 1 0 10z" className="fill-primary" />}
    </svg>
  )
}
