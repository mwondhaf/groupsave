// Constitution, members and roles, invites, and the payout-order draw (T031).
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { errorText, useCall, useRegister } from '../api'
import { isYearOld } from '../server/rules'
import GroupNav from './GroupNav'
import { formatMoney, t } from '../i18n'

export default function Rules({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)
  const [link, setLink] = useState<string>()
  const [copied, setCopied] = useState(false)

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, constitution: c, members } = reg
  const me = members.find((m) => m.userId === userId)
  const treasurer = me?.role === 'TREASURER'
  const started = !!group.currentCycle
  const name = (id: string) => members.find((m) => m.userId === id)?.displayName ?? '?'

  function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const email = String(f.get('email') ?? '').trim().toLowerCase()
    action.mutate(
      { name: 'inviteMember', args: { groupId, role: String(f.get('role')), email: email || undefined } },
      {
        onSuccess: (r) => {
          setLink(`${location.origin}${r.link}`)
          setCopied(false)
        },
      },
    )
  }

  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight text-balance">{group.name} — {t('rules.title')}</h1>
      <p className="text-xs tracking-wide text-muted-foreground uppercase">{t('rules.version', { v: c.version })}</p>
      {action.error && <Alert variant="destructive"><AlertDescription>{errorText(action.error)}</AlertDescription></Alert>}

      <Card>
        <CardContent className="flex flex-col gap-3">
          <p className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('form.contribution')}</span><span>{formatMoney(c.contributionAmount)} · {t(`freq.${c.frequency}`)}</span></p>
          <p className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('form.deadlineDays')}</span><span>{c.deadlineDayOffset}</span></p>
          <p className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('form.lateFine')}</span><span>{formatMoney(c.lateFine)}</span></p>
          <p className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('form.levy')}</span><span>{formatMoney(c.welfareLevy)}</span></p>
          <p className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('form.signatories')}</span><span>{c.signatoriesRequired}</span></p>
          {c.exitRules && <p className="flex flex-col gap-1"><span className="text-xs tracking-wide text-muted-foreground uppercase">{t('form.exitRules')}</span><span>{c.exitRules}</span></p>}
        </CardContent>
      </Card>

      <h2 className="font-serif text-2xl">{t('rules.members')} ({members.length})</h2>
      <div className="flex flex-col gap-2">
        {members.map((m) => (
          <Card key={m.userId}>
            <CardContent className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-serif text-lg">{m.displayName}</span>
              <span className="flex flex-wrap gap-1"><Badge variant="outline">{t(`role.${m.role}`)}</Badge><Badge variant="secondary">{t(`status.${m.status}`)}</Badge></span>
              {treasurer && !started && (
                <NativeSelect aria-label={t('rules.makeRole')} value={m.role} onChange={(e) => action.mutate({ name: 'assignRole', args: { groupId, userId: m.userId, role: e.target.value } })}>
                  {['MEMBER', 'TREASURER', 'SIGNATORY'].map((r) => <NativeSelectOption key={r} value={r}>{t(`role.${r}`)}</NativeSelectOption>)}
                </NativeSelect>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {(c.payoutOrder?.length ?? 0) > 0 && (
        <>
          <h2 className="font-serif text-2xl">{t('rules.payoutOrder')}</h2>
          <ol className="list-decimal pl-5">{c.payoutOrder!.filter(Boolean).map((u) => <li key={u}>{name(u!)}</li>)}</ol>
          {c.lotterySeed && <p className="text-xs tracking-wide text-muted-foreground uppercase">{t('rules.seed', { seed: c.lotterySeed })}</p>}
        </>
      )}

      {group.currentCycle && <p><Link to="/g/$groupId/votes" params={{ groupId }}>{t('rules.propose')} →</Link></p>}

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

      {treasurer && (
        <>
          {!started && (
            <Button disabled={action.isPending} onClick={() => action.mutate({ name: 'drawPayoutOrder', args: { groupId } })}>{t('rules.draw')}</Button>
          )}
          <form onSubmit={invite}>
            <FieldGroup>
            <h2 className="font-serif text-2xl">{t('rules.invite')}</h2>
            <Field>
              <FieldLabel htmlFor="invite-email">{t('rules.inviteEmail')}</FieldLabel>
              <Input id="invite-email" name="email" type="email" />
            </Field>
            <Field>
              <FieldLabel htmlFor="invite-role">{t('rules.makeRole')}</FieldLabel>
              <NativeSelect id="invite-role" name="role" defaultValue="MEMBER" className="w-full">
                {['MEMBER', 'TREASURER', 'SIGNATORY'].map((r) => <NativeSelectOption key={r} value={r}>{t(`role.${r}`)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
            <Button type="submit" size="lg" className="min-h-11" disabled={action.isPending}>{t('rules.invite')}</Button>
            </FieldGroup>
          </form>
          {link && (
            <p className="text-sm">
              {t('rules.inviteLink')} <code className="break-all">{link}</code>{' '}
              {/* The clipboard API needs https or localhost; on plain http the link can still be selected. */}
              {navigator.clipboard && (
                <Button variant="secondary" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}>
                  {copied ? t('rules.copied') : t('rules.copy')}
                </Button>
              )}
            </p>
          )}
        </>
      )}
    </main>
  )
}
