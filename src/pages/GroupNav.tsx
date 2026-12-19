// Section pills, in the same shape as Reclip's MP4 / MP3 switch.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { ChevronLeftIcon, SettingsIcon } from 'lucide-react'
import { useRegister } from '../api'
import { useUserId } from '../authClient'
import { t } from '../i18n'

const off = 'inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium tracking-wide text-muted-foreground uppercase'
const on = 'inline-flex shrink-0 items-center gap-1 rounded-lg bg-foreground px-3 py-2 text-xs font-medium tracking-wide text-background uppercase'

export default function GroupNav({ groupId }: { groupId: string }) {
  const userId = useUserId()
  const treasurer = useRegister(groupId).reg?.members.find((m) => m.userId === userId)?.role === 'TREASURER'
  const nav = useRef<HTMLElement>(null)
  // Many tabs scroll sideways on a phone: keep the current one in view.
  useEffect(() => { nav.current?.querySelector('[data-status="active"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [treasurer])
  const tabs = [
    ['/g/$groupId', 'nav.register'],
    ['/g/$groupId/history', 'nav.history'],
    ['/g/$groupId/welfare', 'nav.welfare'],
    ['/g/$groupId/votes', 'nav.votes'],
    ['/g/$groupId/unit-trust', 'nav.unitTrust'],
    ['/g/$groupId/rules', 'nav.rules'],
  ] as const
  return (
    <nav ref={nav} className="-mx-1 flex gap-1 overflow-x-auto pb-1">
      <Link to="/" className={off} aria-label={t('app.back')}><ChevronLeftIcon /></Link>
      {tabs.map(([to, label]) => (
        <Link key={to} to={to} params={{ groupId }} activeOptions={{ exact: true }} className={off} activeProps={{ className: on }}>
          {t(label)}
        </Link>
      ))}
      {treasurer && (
        <Link to="/g/$groupId/settings" params={{ groupId }} className={off} activeProps={{ className: on }}>
          <SettingsIcon className="size-3.5" />{t('settings.title')}
        </Link>
      )}
    </nav>
  )
}
