// Section pills, in the same shape as Reclip's MP4 / MP3 switch.
import { Link } from '@tanstack/react-router'
import { ChevronLeftIcon } from 'lucide-react'
import { t } from '../i18n'

const off = 'inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium tracking-wide text-muted-foreground uppercase'
const on = 'inline-flex shrink-0 items-center gap-1 rounded-lg bg-foreground px-3 py-2 text-xs font-medium tracking-wide text-background uppercase'

export default function GroupNav({ groupId }: { groupId: string }) {
  const tabs = [
    ['/g/$groupId', 'nav.register'],
    ['/g/$groupId/history', 'nav.history'],
    ['/g/$groupId/welfare', 'nav.welfare'],
    ['/g/$groupId/votes', 'nav.votes'],
    ['/g/$groupId/unit-trust', 'nav.unitTrust'],
    ['/g/$groupId/rules', 'rules.title'],
  ] as const
  return (
    <nav className="noprint -mx-1 flex gap-1 overflow-x-auto pb-1">
      <Link to="/" className={off} aria-label={t('app.back')}><ChevronLeftIcon /></Link>
      {tabs.map(([to, label]) => (
        <Link key={to} to={to} params={{ groupId }} activeOptions={{ exact: true }} className={off} activeProps={{ className: on }}>
          {t(label)}
        </Link>
      ))}
    </nav>
  )
}
