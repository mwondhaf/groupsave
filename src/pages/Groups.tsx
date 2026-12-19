// My groups, email invites waiting for me, and the create-group form (T029).
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { errorText, useCall, useMyGroups } from '../api'
import { t } from '../i18n'

export default function Groups({ userId }: { userId: string }) {
  const mine = useMyGroups(userId)
  const create = useCall()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)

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
          await navigate({ to: '/g/$groupId/rules', params: { groupId } })
        },
      },
    )
  }

  if (mine.isPending) return <p>{t('app.loading')}</p>
  const error = mine.error ?? create.error
  const groups = mine.data?.groups ?? []
  const invites = mine.data?.invites ?? []
  return (
    <main>
      <h1>{t('groups.title')}</h1>
      {error && <p role="alert" className="error">{errorText(error)}</p>}
      {mine.data && groups.length === 0 && <p className="empty">{t('groups.none')}</p>}
      <ul className="list">
        {groups.map((g) => (
          <li key={g.groupId}>
            <Link className="card-link" to="/g/$groupId" params={{ groupId: g.groupId }}>{g.name}</Link>
          </li>
        ))}
      </ul>

      {invites.length > 0 && (
        <section>
          <h2>{t('groups.invites')}</h2>
          <ul className="list">
            {invites.map((i) => (
              <li key={i.id}>
                {i.groupName}{' '}
                <Link className="button" to="/join/$inviteId" params={{ inviteId: i.id }} search={{ t: i.token }}>{t('groups.accept')}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!creating ? (
        <Button onClick={() => setCreating(true)}>{t('groups.create')}</Button>
      ) : (
        <form onSubmit={submit} className="form">
          <h2>{t('groups.create')}</h2>
          <p className="hint">{t('groups.size')}</p>
          <label>{t('form.groupName')}<Input name="name" required maxLength={80} /></label>
          <label>{t('form.yourName')}<Input name="displayName" required maxLength={60} /></label>
          <label>{t('form.contribution')}<Input name="contributionAmount" type="number" min={1} step={1} required inputMode="numeric" /></label>
          <label>
            {t('form.frequency')}
            <select name="frequency" defaultValue="MONTHLY">
              {['WEEKLY', 'FORTNIGHTLY', 'MONTHLY'].map((f) => <option key={f} value={f}>{t(`freq.${f}`)}</option>)}
            </select>
          </label>
          <label>{t('form.deadlineDays')}<Input name="deadlineDayOffset" type="number" min={0} max={27} defaultValue="7" required /></label>
          <label>{t('form.lateFine')}<Input name="lateFine" type="number" min={0} step={1} defaultValue="0" required inputMode="numeric" /></label>
          <label>{t('form.levy')}<Input name="welfareLevy" type="number" min={0} step={1} defaultValue="0" required inputMode="numeric" /></label>
          <label>{t('form.signatories')}<Input name="signatoriesRequired" type="number" min={2} max={3} defaultValue="2" required /></label>
          <label>{t('form.exitRules')}<Textarea name="exitRules" rows={3} /></label>
          <div className="row">
            <Button type="submit" disabled={create.isPending}>{t('form.save')}</Button>
            <Button type="button" className="secondary" onClick={() => setCreating(false)}>{t('form.cancel')}</Button>
          </div>
        </form>
      )}
    </main>
  )
}
