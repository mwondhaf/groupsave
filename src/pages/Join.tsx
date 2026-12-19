// Accept an invite from a link: /join/<inviteId>?t=<token> (T030).
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import type { FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { errorText, useCall } from '../api'
import { t } from '../i18n'

export default function Join({ inviteId, token }: { inviteId: string; token: string }) {
  const accept = useCall()
  const navigate = useNavigate()

  function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const displayName = String(new FormData(e.currentTarget).get('displayName')).trim()
    accept.mutate(
      { name: 'acceptInvite', args: { inviteId, token, displayName } },
      {
        onSuccess: async ({ groupId }) => {
          await navigate({ to: '/g/$groupId', params: { groupId } })
        },
      },
    )
  }

  return (
    <main>
      <h1>{t('join.title')}</h1>
      {accept.error && <p role="alert" className="error">{errorText(accept.error)}</p>}
      <form onSubmit={join} className="form">
        <label>{t('form.yourName')}<Input name="displayName" required maxLength={60} /></label>
        <Button type="submit" disabled={accept.isPending}>{accept.isPending ? t('join.done') : t('join.button')}</Button>
      </form>
    </main>
  )
}
