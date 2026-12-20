// The treasurer's settings: how members pay, invites, roles and the payout draw, in one place.
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Link } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { errorText, useCall, useRegister, type Register } from '../api'
import { shareToWhatsApp } from '../lib/share'
import { hasStarted } from '../server/rules'
import { payloadOf } from './Votes'
import { CURRENCIES, t } from '../i18n'
import GroupNav from './GroupNav'
import { STANDARD_GUIDE } from './Guide'

const ROLES = ['MEMBER', 'TREASURER', 'SIGNATORY']

export default function Settings({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)
  const [link, setLink] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [guideText, setGuideText] = useState<string>()
  const [editing, setEditing] = useState<string>() // member whose name/phone form is open
  const [tab, setTab] = useState<'group' | 'payments' | 'members' | 'payouts'>('group')

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, members, constitution: c, entries } = reg
  if (members.find((m) => m.userId === userId)?.role !== 'TREASURER') {
    return (
      <main className="flex flex-col gap-4">
        <GroupNav groupId={groupId} />
        <p>{t('settings.treasurerOnly')}</p>
      </main>
    )
  }
  const started = hasStarted(group)
  const betweenRounds = started && !group.currentCycle
  const guideUrl = `${location.origin}/guide/${groupId}`
  const guideValue = guideText ?? group.guide ?? STANDARD_GUIDE

  function saveName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim()
    action.mutate({ name: 'setGroupName', args: { groupId, name } }, { onSuccess: () => toast.success(t('settings.nameSaved')) })
  }

  function saveCurrency(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const currency = String(new FormData(e.currentTarget).get('currency') ?? '')
    action.mutate({ name: 'setCurrency', args: { groupId, currency } }, { onSuccess: () => toast.success(t('settings.currencySaved')) })
  }

  function saveRules(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const values = {
      contributionAmount: Number(f.get('contributionAmount')),
      frequency: String(f.get('frequency') ?? ''),
      deadlineDayOffset: Number(f.get('deadlineDayOffset')),
      lateFine: Number(f.get('lateFine')),
      welfareLevy: Number(f.get('welfareLevy')),
      signatoriesRequired: Number(f.get('signatoriesRequired')),
      exitRules: String(f.get('exitRules') ?? '').trim(),
    }
    if (!started) {
      action.mutate({ name: 'updateRules', args: { groupId, ...values } }, { onSuccess: () => toast.success(t('settings.rulesSaved')) })
      return
    }
    const changes: Record<string, unknown> = {}
    if (values.contributionAmount !== c.contributionAmount) changes.contributionAmount = values.contributionAmount
    if (values.frequency !== c.frequency) changes.frequency = values.frequency
    if (values.deadlineDayOffset !== c.deadlineDayOffset) changes.deadlineDayOffset = values.deadlineDayOffset
    if (values.lateFine !== c.lateFine) changes.lateFine = values.lateFine
    if (values.welfareLevy !== c.welfareLevy) changes.welfareLevy = values.welfareLevy
    if (values.signatoriesRequired !== c.signatoriesRequired) changes.signatoriesRequired = values.signatoriesRequired
    if (values.exitRules !== (c.exitRules ?? '')) changes.exitRules = values.exitRules
    if (!Object.keys(changes).length) return
    if (confirm(t('settings.rulesVoteConfirm'))) {
      action.mutate(
        { name: 'propose', args: { groupId, kind: 'RULE_CHANGE', payload: JSON.stringify(changes) } },
        { onSuccess: () => toast.success(t('settings.rulesProposed')) },
      )
    }
  }

  function saveInstructions(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const text = String(new FormData(e.currentTarget).get('instructions') ?? '')
    action.mutate({ name: 'setPaymentInstructions', args: { groupId, text } }, { onSuccess: () => toast.success(t('settings.saved')) })
  }

  function saveGuide(text: string) {
    action.mutate({ name: 'setGuide', args: { groupId, text } }, { onSuccess: () => toast.success(t('settings.guideSaved')) })
  }

  function addMember(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    action.mutate(
      { name: 'addMember', args: { groupId, displayName: String(f.get('displayName') ?? ''), phone: String(f.get('phone') ?? '') } },
      { onSuccess: () => { form.reset(); toast.success(t('toast.memberAdded')) } },
    )
  }

  function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const email = String(f.get('email') ?? '').trim().toLowerCase()
    action.mutate(
      { name: 'inviteMember', args: { groupId, role: String(f.get('role')), email: email || undefined } },
      { onSuccess: (r) => { setLink(`${location.origin}${r.link}`); setCopied(false); toast.success(t('toast.inviteReady')) } },
    )
  }

  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight text-balance">{t('settings.title')}</h1>
      {action.error && <Alert variant="destructive"><AlertDescription>{errorText(action.error)}</AlertDescription></Alert>}

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'group' | 'payments' | 'members' | 'payouts')}>
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="group">{t('settings.tab.group')}</TabsTrigger>
          <TabsTrigger value="payments">{t('settings.tab.payments')}</TabsTrigger>
          <TabsTrigger value="members">{t('settings.tab.members')}</TabsTrigger>
          <TabsTrigger value="payouts">{t('settings.tab.payouts')}</TabsTrigger>
        </TabsList>
        <TabsContent value="group" className="flex flex-col gap-4 pt-2">
      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('settings.nameTitle')}</CardTitle>
          <CardDescription>{t('settings.nameHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveName}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="group-name">{t('form.groupName')}</FieldLabel>
                <Input id="group-name" name="name" required maxLength={80} defaultValue={group.name} />
              </Field>
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={action.isPending}>{t('settings.saveName')}</Button>
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('settings.currencyTitle')}</CardTitle>
          <CardDescription>{entries.length ? t('settings.currencyLocked') : t('settings.currencyHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveCurrency}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="settings-currency">{t('form.currency')}</FieldLabel>
                <NativeSelect id="settings-currency" name="currency" className="w-full" defaultValue={group.currency} disabled={entries.length > 0}>
                  {CURRENCIES.map((x) => <NativeSelectOption key={x} value={x}>{x}</NativeSelectOption>)}
                </NativeSelect>
              </Field>
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={action.isPending || entries.length > 0}>{t('settings.saveCurrency')}</Button>
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('rules.title')}</CardTitle>
          <CardDescription>{started ? t('settings.rulesVoteHint') : t('settings.rulesEditHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form key={`${c.version}-${c.effectiveFromCycle}`} onSubmit={saveRules}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="rule-contribution">{t('form.contribution', { currency: group.currency })}</FieldLabel>
                <Input id="rule-contribution" name="contributionAmount" type="number" min={1} step={1} required inputMode="numeric" defaultValue={String(c.contributionAmount)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="rule-frequency">{t('form.frequency')}</FieldLabel>
                <NativeSelect id="rule-frequency" name="frequency" className="w-full" defaultValue={c.frequency}>
                  {['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY'].map((x) => <NativeSelectOption key={x} value={x}>{t(`freq.${x}`)}</NativeSelectOption>)}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="rule-deadline">{t('form.deadlineDays')}</FieldLabel>
                <Input id="rule-deadline" name="deadlineDayOffset" type="number" min={0} max={30} step={1} required defaultValue={String(c.deadlineDayOffset)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="rule-fine">{t('form.lateFine', { currency: group.currency })}</FieldLabel>
                <Input id="rule-fine" name="lateFine" type="number" min={0} step={1} required inputMode="numeric" defaultValue={String(c.lateFine)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="rule-levy">{t('form.levy', { currency: group.currency })}</FieldLabel>
                <Input id="rule-levy" name="welfareLevy" type="number" min={0} step={1} required inputMode="numeric" defaultValue={String(c.welfareLevy)} />
                <FieldDescription>{t('form.levyHint')}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="rule-signatories">{t('form.signatories')}</FieldLabel>
                <Input id="rule-signatories" name="signatoriesRequired" type="number" min={2} max={3} step={1} required defaultValue={String(c.signatoriesRequired)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="rule-exit">{t('form.exitRules')}</FieldLabel>
                <Textarea id="rule-exit" name="exitRules" rows={3} maxLength={1000} defaultValue={c.exitRules ?? ''} />
              </Field>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={action.isPending || !navigator.onLine}>{started ? t('settings.proposeRules') : t('settings.saveRules')}</Button>
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

        </TabsContent>
        <TabsContent value="payments" className="flex flex-col gap-4 pt-2">
      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('pay.howTitle')}</CardTitle>
          <CardDescription>{t('settings.howHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveInstructions}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="instructions" className="sr-only">{t('pay.howTitle')}</FieldLabel>
                <Textarea
                  id="instructions"
                  name="instructions"
                  rows={5}
                  maxLength={1000}
                  defaultValue={group.paymentInstructions ?? ''}
                  placeholder={t('settings.howPlaceholder')}
                />
              </Field>
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={action.isPending}>{t('form.save')}</Button>
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('guide.title')}</CardTitle>
          <CardDescription>{t('settings.guideHint')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Textarea
            aria-label={t('guide.title')}
            rows={10}
            maxLength={20000}
            className="font-mono text-xs"
            value={guideValue}
            onChange={(e) => { setGuideText(e.target.value) }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={action.isPending} onClick={() => saveGuide(guideValue === STANDARD_GUIDE ? '' : guideValue)}>{t('settings.saveGuide')}</Button>
            <Link to="/guide/$groupId" params={{ groupId }} className={buttonVariants({ variant: 'secondary' })}>{t('settings.guideOpen')}</Link>
            <Button variant="ghost" onClick={() => void shareToWhatsApp(t('settings.guideMessage', { group: group.name, link: guideUrl }))}>{t('settings.sendWhatsApp')}</Button>
            {group.guide && <Button variant="ghost" disabled={action.isPending} onClick={() => { setGuideText(STANDARD_GUIDE); saveGuide('') }}>{t('settings.guideReset')}</Button>}
          </div>
        </CardContent>
      </Card>

        </TabsContent>
        <TabsContent value="members" className="flex flex-col gap-4 pt-2">
      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('settings.addTitle')}</CardTitle>
          <CardDescription>{t('settings.addHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={addMember}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="add-name">{t('settings.addName')}</FieldLabel>
                <Input id="add-name" name="displayName" required maxLength={60} autoComplete="off" />
              </Field>
              <Field>
                <FieldLabel htmlFor="add-phone">{t('settings.addPhone')}</FieldLabel>
                <Input id="add-phone" name="phone" type="tel" inputMode="tel" maxLength={20} placeholder="0772 000 000" />
              </Field>
              <Button type="submit" size="lg" className="min-h-11" disabled={action.isPending}>{t('settings.addButton')}</Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('settings.inviteTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form onSubmit={invite}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="invite-email">{t('settings.inviteEmail')}</FieldLabel>
                <Input id="invite-email" name="email" type="email" />
                <FieldDescription>{t('settings.inviteEmailHint')}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="invite-role">{t('rules.makeRole')}</FieldLabel>
                <NativeSelect id="invite-role" name="role" defaultValue="MEMBER" className="w-full">
                  {ROLES.map((r) => <NativeSelectOption key={r} value={r}>{t(`role.${r}`)}</NativeSelectOption>)}
                </NativeSelect>
              </Field>
              <Button type="submit" size="lg" className="min-h-11" disabled={action.isPending}>{t('rules.invite')}</Button>
            </FieldGroup>
          </form>
          {link && (
            <div className="flex flex-col gap-2 rounded-lg bg-muted p-3 text-sm">
              <span className="text-muted-foreground">{t('rules.inviteLink')}</span>
              <code className="break-all">{link}</code>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => void shareToWhatsApp(t('settings.inviteMessage', { group: group.name, link, guide: guideUrl }))}>{t('settings.sendWhatsApp')}</Button>
                {/* The clipboard API needs https or localhost; on plain http the link can still be selected. */}
                {navigator.clipboard && (
                  <Button variant="ghost" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}>
                    {copied ? t('rules.copied') : t('rules.copy')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="gap-0 pb-0">
        <CardHeader className="pb-2">
          <CardTitle className="font-serif text-xl font-normal">{t('settings.roles')}</CardTitle>
          <CardDescription>{started ? t('settings.rolesVote') : t('settings.rolesHint')}</CardDescription>
        </CardHeader>
        {members.map((m) => {
          const roleVote = reg.proposals.find((p) => p.kind === 'ROLE_CHANGE' && p.status === 'OPEN' && payloadOf(p).userId === m.userId)
          return (
            <div key={m.userId} className="flex flex-col gap-2 border-t border-border/60 px-4 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <button type="button" className="flex min-w-0 flex-col text-left" onClick={() => setEditing(editing === m.userId ? undefined : m.userId)} aria-expanded={editing === m.userId}>
                  <span className="truncate font-serif text-lg underline-offset-4 hover:underline">{m.displayName}</span>
                  <span className="text-xs text-muted-foreground">
                    {[!m.email && t('settings.noApp'), m.phone, m.status !== 'ACTIVE' && t(`status.${m.status}`)].filter(Boolean).join(' · ')}
                  </span>
                </button>
                {roleVote ? (
                  <Link to="/g/$groupId/votes" params={{ groupId }} className="shrink-0 text-xs text-primary">{t('settings.roleVoteOpen', { role: t(`role.${payloadOf(roleVote).role}`) })}</Link>
                ) : !m.email || m.status === 'EXITED' ? (
                  <span className="text-sm text-muted-foreground">{t(`role.${m.role}`)}</span>
                ) : (
                  <NativeSelect size="sm" aria-label={t('settings.roleFor', { name: m.displayName })} value={m.role} disabled={action.isPending} onChange={(e) => {
                    const role = e.target.value
                    if (role === m.role) return
                    if (!started) return action.mutate({ name: 'assignRole', args: { groupId, userId: m.userId, role } }, { onSuccess: () => toast.success(t('toast.saved')) })
                    // After the start a role changes by members' vote (FR-010a).
                    if (confirm(t('settings.roleVoteConfirm', { name: m.displayName, role: t(`role.${role}`) }))) {
                      action.mutate({ name: 'propose', args: { groupId, kind: 'ROLE_CHANGE', payload: JSON.stringify({ userId: m.userId, role }) } }, { onSuccess: () => toast.success(t('toast.proposalStarted')) })
                    } else {
                      e.target.value = m.role
                    }
                  }}>
                    {ROLES.map((r) => <NativeSelectOption key={r} value={r}>{t(`role.${r}`)}</NativeSelectOption>)}
                  </NativeSelect>
                )}
              </div>
              {editing === m.userId && (
                <form onSubmit={(e) => {
                  e.preventDefault()
                  const f = new FormData(e.currentTarget)
                  action.mutate({ name: 'updateMember', args: { groupId, userId: m.userId, displayName: String(f.get('displayName') ?? ''), phone: String(f.get('phone') ?? '') } }, { onSuccess: () => { setEditing(undefined); toast.success(t('toast.saved')) } })
                }}>
                  <FieldGroup className="gap-3">
                    <Field>
                      <FieldLabel htmlFor={`name-${m.userId}`}>{t('settings.addName')}</FieldLabel>
                      <Input id={`name-${m.userId}`} name="displayName" required maxLength={60} defaultValue={m.displayName} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`phone-${m.userId}`}>{t('settings.addPhone')}</FieldLabel>
                      <Input id={`phone-${m.userId}`} name="phone" type="tel" inputMode="tel" maxLength={20} defaultValue={m.phone ?? ''} />
                    </Field>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={action.isPending}>{t('form.save')}</Button>
                      <Button type="button" variant="ghost" onClick={() => setEditing(undefined)}>{t('form.cancel')}</Button>
                    </div>
                  </FieldGroup>
                </form>
              )}
            </div>
          )
        })}
      </Card>

        </TabsContent>
        <TabsContent value="payouts" className="flex flex-col gap-4 pt-2">
      {group.currentCycle && <PayoutOrder groupId={groupId} reg={reg} busy={action.isPending} onSwap={(a, b) => action.mutate({ name: 'swapTurns', args: { groupId, a, b } }, { onSuccess: () => toast.success(t('toast.saved')) })} />}

      {betweenRounds && (
        <Card>
          <CardHeader>
            <CardTitle className="font-serif text-xl font-normal">{t('settings.nextRound')}</CardTitle>
            <CardDescription>{t('settings.nextRoundHint', { n: group.rotationsCompleted })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button disabled={action.isPending} onClick={() => action.mutate({ name: 'startNextRound', args: { groupId, redraw: false } }, { onSuccess: () => toast.success(t('toast.nextRoundStarted')) })}>{t('settings.sameOrder')}</Button>
            <Button variant="secondary" disabled={action.isPending} onClick={() => action.mutate({ name: 'startNextRound', args: { groupId, redraw: true } }, { onSuccess: () => toast.success(t('toast.nextRoundStarted')) })}>{t('settings.redraw')}</Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('settings.payoutVotes')}</CardTitle>
          <CardDescription>{started ? t('settings.rulesStarted') : t('settings.drawHint')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {!started && (
            <Button disabled={action.isPending} onClick={() => action.mutate({ name: 'drawPayoutOrder', args: { groupId } }, { onSuccess: () => toast.success(t('toast.saved')) })}>{t('rules.draw')}</Button>
          )}
          <Link to="/g/$groupId/rules" params={{ groupId }} className={buttonVariants({ variant: 'secondary' })}>{t('settings.viewRules')}</Link>
          {started && <Link to="/g/$groupId/votes" params={{ groupId }} className={buttonVariants({ variant: 'secondary' })}>{t('rules.propose')}</Link>}
        </CardContent>
      </Card>
        </TabsContent>
      </Tabs>
    </main>
  )
}

/** This round's order: who has collected, who collects now, and swapping two upcoming turns. */
function PayoutOrder({ reg, busy, onSwap }: { groupId: string; reg: Register; busy: boolean; onSwap: (a: string, b: string) => void }) {
  const { group, constitution: c, members, cycles } = reg
  const name = (id: string) => members.find((m) => m.userId === id)?.displayName ?? '?'
  const thisRound = cycles.filter((x) => x.rotation === group.rotation)
  const collected = new Set(thisRound.filter((x) => x.status === 'COMPLETE').map((x) => x.recipientUserId))
  const now = thisRound.find((x) => x.number === group.currentCycle)?.recipientUserId
  const order = ((c.payoutOrder ?? []).filter(Boolean) as string[]).filter((u) => members.find((m) => m.userId === u)?.status === 'ACTIVE' || collected.has(u))
  const upcoming = order.filter((u) => !collected.has(u) && members.find((m) => m.userId === u)?.status === 'ACTIVE')
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-serif text-xl font-normal">{t('rules.payoutOrder')}</CardTitle>
        <CardDescription>{t('settings.swapHint')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ol aria-label={t('rules.payoutOrder')} className="flex flex-col gap-1">
          {order.map((u, i) => (
            <li key={u} className="flex items-center justify-between gap-2 text-sm">
              <span className={collected.has(u) ? 'text-muted-foreground line-through' : undefined}>{i + 1}. {name(u)}</span>
              <span className="text-xs text-muted-foreground">{collected.has(u) ? t('settings.collected') : u === now ? t('settings.collectsNow') : ''}</span>
            </li>
          ))}
        </ol>
        {upcoming.length > 1 && (
          <div className="flex flex-wrap items-end gap-2">
            {[[a, setA, 'settings.swapA'], [b, setB, 'settings.swapB']].map(([v, set, label]) => (
              <Field key={label as string} className="min-w-36 flex-1">
                <FieldLabel>{t(label as string)}</FieldLabel>
                <NativeSelect size="sm" className="w-full" aria-label={t(label as string)} value={v as string} onChange={(e) => (set as (x: string) => void)(e.target.value)}>
                  <NativeSelectOption value="">—</NativeSelectOption>
                  {upcoming.map((u) => <NativeSelectOption key={u} value={u}>{name(u)}</NativeSelectOption>)}
                </NativeSelect>
              </Field>
            ))}
            <Button variant="secondary" disabled={busy || !a || !b || a === b} onClick={() => { onSwap(a, b); setA(''); setB('') }}>{t('settings.swap')}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
