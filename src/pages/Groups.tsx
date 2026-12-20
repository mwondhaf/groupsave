// My groups, email invites waiting for me, and the create-group form (T029).
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { errorText, useCall, useMyGroups } from '../api'
import { CURRENCIES, t } from '../i18n'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'

export default function Groups({ userId }: { userId: string }) {
  const mine = useMyGroups(userId)
  const create = useCall()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const [currency, setCur] = useState<string>('UGX')

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const n = (k: string) => Number(f.get(k))
    create.mutate(
      {
        name: 'createGroup',
        args: {
          name: String(f.get('name')).trim(),
          displayName: String(f.get('displayName')).trim(),
          currency,
          contributionAmount: n('contributionAmount'),
          frequency: String(f.get('frequency')),
          deadlineDayOffset: n('deadlineDayOffset'),
          lateFine: n('lateFine'),
          welfareLevy: n('welfareLevy'),
          signatoriesRequired: n('signatoriesRequired'),
          exitRules: String(f.get('exitRules') ?? ''),
        },
      },
      {
        onSuccess: async ({ groupId }) => {
          await navigate({ to: '/g/$groupId/settings', params: { groupId } })
        },
      },
    )
  }

  if (mine.isPending) return <p className="text-muted-foreground">{t('app.loading')}</p>
  const error = mine.error ?? create.error
  const groups = mine.data?.groups ?? []
  const invites = mine.data?.invites ?? []
  return (
    <main className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-3">
        <h1 className="font-serif text-3xl tracking-tight">{t('groups.title')}</h1>
        {!creating && <Button onClick={() => setCreating(true)}>{t('groups.create')}</Button>}
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{errorText(error)}</AlertDescription></Alert>}
      {mine.data && groups.length === 0 && (
        <Empty>
          <EmptyHeader><EmptyDescription>{t('groups.none')}</EmptyDescription></EmptyHeader>
        </Empty>
      )}
      <div className="flex flex-col gap-2">
        {groups.map((g) => (
          <Link key={g.groupId} to="/g/$groupId" params={{ groupId: g.groupId }}>
            <Card>
              <CardHeader>
                <CardTitle className="font-serif text-xl">{g.name}</CardTitle>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>

      {invites.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-serif text-2xl">{t('groups.invites')}</h2>
          {invites.map((i) => (
            <Card key={i.id}>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle className="font-serif">{i.groupName}</CardTitle>
                <Button nativeButton={false} render={<Link to="/join/$inviteId" params={{ inviteId: i.id }} search={{ t: i.token }} />}>{t('groups.accept')}</Button>
              </CardHeader>
            </Card>
          ))}
        </section>
      )}

      {creating && (
        <form onSubmit={submit}>
          <FieldGroup>
            <h2 className="font-serif text-2xl">{t('groups.create')}</h2>
            <FieldDescription>{t('groups.size')}</FieldDescription>
            <Field>
              <FieldLabel htmlFor="name">{t('form.groupName')}</FieldLabel>
              <Input id="name" name="name" required maxLength={80} />
            </Field>
            <Field>
              <FieldLabel htmlFor="displayName">{t('form.yourName')}</FieldLabel>
              <Input id="displayName" name="displayName" required maxLength={60} />
            </Field>
            <Field>
              <FieldLabel htmlFor="currency">{t('form.currency')}</FieldLabel>
              <NativeSelect id="currency" value={currency} onChange={(e) => setCur(e.target.value)} className="w-full">
                {CURRENCIES.map((c) => <NativeSelectOption key={c} value={c}>{c}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="contributionAmount">{t('form.contribution', { currency })}</FieldLabel>
              <Input id="contributionAmount" name="contributionAmount" type="number" min={1} step={1} required inputMode="numeric" />
            </Field>
            <Field>
              <FieldLabel htmlFor="frequency">{t('form.frequency')}</FieldLabel>
              <NativeSelect id="frequency" name="frequency" defaultValue="MONTHLY" className="w-full">
                {['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY'].map((f) => <NativeSelectOption key={f} value={f}>{t(`freq.${f}`)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="deadlineDayOffset">{t('form.deadlineDays')}</FieldLabel>
              <Input id="deadlineDayOffset" name="deadlineDayOffset" type="number" min={0} max={27} defaultValue="7" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="lateFine">{t('form.lateFine', { currency })}</FieldLabel>
              <Input id="lateFine" name="lateFine" type="number" min={0} step={1} defaultValue="0" required inputMode="numeric" />
            </Field>
            <Field>
              <FieldLabel htmlFor="welfareLevy">{t('form.levy', { currency })}</FieldLabel>
              <Input id="welfareLevy" name="welfareLevy" type="number" min={0} step={1} defaultValue="0" required inputMode="numeric" />
              <FieldDescription>{t('form.levyHint')}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="signatoriesRequired">{t('form.signatories')}</FieldLabel>
              <Input id="signatoriesRequired" name="signatoriesRequired" type="number" min={2} max={3} defaultValue="2" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="exitRules">{t('form.exitRules')}</FieldLabel>
              <Textarea id="exitRules" name="exitRules" rows={3} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="lg" className="min-h-11" disabled={create.isPending}>{t('form.save')}</Button>
              <Button type="button" variant="secondary" size="lg" className="min-h-11" onClick={() => setCreating(false)}>{t('form.cancel')}</Button>
            </div>
          </FieldGroup>
        </form>
      )}
    </main>
  )
}
