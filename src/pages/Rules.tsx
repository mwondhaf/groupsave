// The group's rules, roles and payout order, read-only; treasurers change setup in Settings (T031).
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Link } from '@tanstack/react-router'
import { errorText, useCall, useRegister } from '../api'
import { isYearOld } from '../server/rules'
import GroupNav from './GroupNav'
import { formatMoney, t } from '../i18n'

export default function Rules({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, constitution: c, members } = reg
  const me = members.find((m) => m.userId === userId)
  const name = (id: string) => members.find((m) => m.userId === id)?.displayName ?? '?'
  const withRole = (role: string) => members.filter((m) => m.role === role && m.status !== 'EXITED').map((m) => m.displayName).join(', ')
  const rows: [string, string | number][] = [
    [t('rules.contribution'), `${formatMoney(c.contributionAmount)} · ${t(`freq.${c.frequency}`)}`],
    [t('rules.deadline'), c.deadlineDayOffset],
    [t('rules.lateFine'), formatMoney(c.lateFine)],
    [t('rules.levy'), formatMoney(c.welfareLevy)],
    [t('rules.signatories'), c.signatoriesRequired],
    [t('role.TREASURER'), withRole('TREASURER') || '—'],
    [t('role.SIGNATORY'), withRole('SIGNATORY') || '—'],
  ]

  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight text-balance">{t('rules.title')}</h1>
      {action.error && <Alert variant="destructive"><AlertDescription>{errorText(action.error)}</AlertDescription></Alert>}

      <Card className="gap-0 py-0">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 border-b border-border/60 px-4 py-3 last:border-b-0">
            <span className="text-xs tracking-wide text-muted-foreground uppercase">{k}</span>
            <span className="text-right">{v}</span>
          </div>
        ))}
      </Card>
      {c.exitRules && (
        <section className="flex flex-col gap-1">
          <h2 className="text-xs tracking-wide text-muted-foreground uppercase">{t('form.exitRules')}</h2>
          <p className="whitespace-pre-line">{c.exitRules}</p>
        </section>
      )}

      {(c.payoutOrder?.length ?? 0) > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs tracking-wide text-muted-foreground uppercase">{t('rules.payoutOrder')}</h2>
          <ol className="list-decimal pl-5">{c.payoutOrder!.filter(Boolean).map((u) => <li key={u}>{name(u!)}</li>)}</ol>
          {c.lotterySeed && <p className="text-xs text-muted-foreground">{t('rules.seed', { seed: c.lotterySeed })}</p>}
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        {t('rules.version', { v: c.version })}
        {group.currentCycle && <> · <Link to="/g/$groupId/votes" params={{ groupId }} className="text-primary">{t('rules.propose')} →</Link></>}
      </p>

      {/* FR-012 phase 3: a member may have their own payout invested instead of paid out. */}
      {me && me.status !== 'EXITED' && isYearOld(group.startedAt, new Date()) && (
        <Field orientation="horizontal">
          <Checkbox
            checked={!!me.investPayout}
            disabled={action.isPending || !navigator.onLine}
            onCheckedChange={(checked) => action.mutate({ name: 'setInvestPayout', args: { groupId, investPayout: checked === true } })}
          />
          <FieldLabel>{t('rules.investPayout')}</FieldLabel>
        </Field>
      )}
    </main>
  )
}
