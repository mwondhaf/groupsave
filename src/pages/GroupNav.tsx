// Tabs shared by a group's pages.
import { Link } from '@tanstack/react-router'
import { t } from '../i18n'

export default function GroupNav({ groupId }: { groupId: string }) {
  const tabs = [
    ['/g/$groupId', 'nav.register'],
    ['/g/$groupId/welfare', 'nav.welfare'],
    ['/g/$groupId/votes', 'nav.votes'],
    ['/g/$groupId/unit-trust', 'nav.unitTrust'],
    ['/g/$groupId/rules', 'rules.title'],
  ] as const
  return (
    <nav className="row tabs noprint">
      <Link to="/">←</Link>
      {tabs.map(([to, label]) => (
        <Link key={to} to={to} params={{ groupId }} activeOptions={{ exact: true }} activeProps={{ className: 'active' }}>
          {t(label)}
        </Link>
      ))}
    </nav>
  )
}
