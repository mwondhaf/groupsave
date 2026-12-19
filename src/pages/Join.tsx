// Accept an invite from a link: /join/<inviteId>?t=<token> (T030).
import type { FormEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { errorText, useCall } from '../api'
import { t } from '../i18n'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export default function Join({ inviteId, token }: { inviteId: string; token: string }) {
  const accept = useCall()
  const navigate = useNavigate()

  function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const displayName = String(new FormData(e.currentTarget).get('displayName')).trim()
    accept.mutate(
      { name: 'acceptInvite', args: { inviteId, token, displayName } },
      { onSuccess: async ({ groupId }) => { await navigate({ to: '/g/$groupId', params: { groupId } }) } },
    )
  }

  return (
    <main className="flex flex-col gap-6">
      <h1 className="font-serif text-3xl tracking-tight text-balance">{t('join.title')}</h1>
      {accept.error && <Alert variant="destructive"><AlertDescription>{errorText(accept.error)}</AlertDescription></Alert>}
      <form onSubmit={join}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="displayName">{t('form.yourName')}</FieldLabel>
            <Input id="displayName" name="displayName" required maxLength={60} />
          </Field>
          <Button type="submit" size="lg" className="min-h-11" disabled={accept.isPending}>{accept.isPending ? t('join.done') : t('join.button')}</Button>
        </FieldGroup>
      </form>
      <Link to="/guide" className="text-sm text-primary">{t('guide.read')} →</Link>
    </main>
  )
}
