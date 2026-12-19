// The treasurer's settings: how members pay, invites, roles and the payout draw, in one place.
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { Link } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { errorText, useCall, useRegister } from '../api'
import { shareToWhatsApp } from '../lib/share'
import { t } from '../i18n'
import GroupNav from './GroupNav'

const ROLES = ['MEMBER', 'TREASURER', 'SIGNATORY']

export default function Settings({ groupId, userId }: { groupId: string; userId: string }) {
  const { reg, error: loadError } = useRegister(groupId)
  const action = useCall(groupId)
  const [link, setLink] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)

  if (!reg) return <p>{loadError ?? t('app.loading')}</p>
  const { group, members } = reg
  if (members.find((m) => m.userId === userId)?.role !== 'TREASURER') {
    return (
      <main className="flex flex-col gap-4">
        <GroupNav groupId={groupId} />
        <p>{t('settings.treasurerOnly')}</p>
      </main>
    )
  }
  const started = !!group.currentCycle

  function saveInstructions(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const text = String(new FormData(e.currentTarget).get('instructions') ?? '')
    action.mutate({ name: 'setPaymentInstructions', args: { groupId, text } }, { onSuccess: () => setSaved(true) })
  }

  function addMember(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    action.mutate(
      { name: 'addMember', args: { groupId, displayName: String(f.get('displayName') ?? ''), phone: String(f.get('phone') ?? '') } },
      { onSuccess: () => form.reset() },
    )
  }

  function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const email = String(f.get('email') ?? '').trim().toLowerCase()
    action.mutate(
      { name: 'inviteMember', args: { groupId, role: String(f.get('role')), email: email || undefined } },
      { onSuccess: (r) => { setLink(`${location.origin}${r.link}`); setCopied(false) } },
    )
  }

  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight text-balance">{t('settings.title')}</h1>
      {action.error && <Alert variant="destructive"><AlertDescription>{errorText(action.error)}</AlertDescription></Alert>}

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
                  onChange={() => setSaved(false)}
                />
              </Field>
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={action.isPending}>{t('form.save')}</Button>
                {saved && <span className="text-sm text-muted-foreground" role="status">{t('settings.saved')}</span>}
              </div>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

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
                <Button variant="secondary" onClick={() => void shareToWhatsApp(t('settings.inviteMessage', { group: group.name, link }))}>{t('settings.sendWhatsApp')}</Button>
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
          <CardDescription>{started ? t('settings.rolesLocked') : t('settings.rolesHint')}</CardDescription>
        </CardHeader>
        {members.map((m) => (
          <div key={m.userId} className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-2.5">
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-serif text-lg">{m.displayName}</span>
              {!m.email && (
                <span className="text-xs text-muted-foreground">
                  {t('settings.noApp')}{m.phone && <> · <a href={`tel:${m.phone.replace(/\s/g, '')}`} className="text-primary">{m.phone}</a></>}
                </span>
              )}
            </span>
            {started || !m.email ? (
              <span className="text-sm text-muted-foreground">{t(`role.${m.role}`)}</span>
            ) : (
              <NativeSelect size="sm" aria-label={t('settings.roleFor', { name: m.displayName })} value={m.role} onChange={(e) => action.mutate({ name: 'assignRole', args: { groupId, userId: m.userId, role: e.target.value } })}>
                {ROLES.map((r) => <NativeSelectOption key={r} value={r}>{t(`role.${r}`)}</NativeSelectOption>)}
              </NativeSelect>
            )}
          </div>
        ))}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-xl font-normal">{t('rules.title')}</CardTitle>
          <CardDescription>{started ? t('settings.rulesStarted') : t('settings.drawHint')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {!started && (
            <Button disabled={action.isPending} onClick={() => action.mutate({ name: 'drawPayoutOrder', args: { groupId } })}>{t('rules.draw')}</Button>
          )}
          <Link to="/g/$groupId/rules" params={{ groupId }} className={buttonVariants({ variant: 'secondary' })}>{t('settings.viewRules')}</Link>
          {started && <Link to="/g/$groupId/votes" params={{ groupId }} className={buttonVariants({ variant: 'secondary' })}>{t('rules.propose')}</Link>}
        </CardContent>
      </Card>
    </main>
  )
}
