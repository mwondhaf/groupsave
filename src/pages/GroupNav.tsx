// Tabs shared by a group's pages.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { t } from '../i18n'

export default function GroupNav({ groupId }: { groupId: string }) {
  const tabs = [
    ['/g/$groupId', 'nav.register'],
    ['/g/$groupId/welfare', 'nav.welfare'],
    ['/g/$groupId/votes', 'nav.votes'],
    ['/g/$groupId/unit-trust', 'nav.unitTrust'],
    ['/g/$groupId/rules', 'rules.title'],
  ] as const
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    // Bring the active tab into view inside the strip (scrollLeft, so the page itself never jumps).
    const el = nav.current, a = el?.querySelector<HTMLElement>('.active')
    if (el && a) el.scrollLeft = a.offsetLeft - el.offsetLeft - 32
  }, [])
  return (
    <nav ref={nav} className="row tabs noprint">
      <Link to="/" className="back" aria-label={t('app.back')}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
      </Link>
      {tabs.map(([to, label]) => (
        <Link key={to} to={to} params={{ groupId }} activeOptions={{ exact: true }} activeProps={{ className: 'active' }}>
          {t(label)}
        </Link>
      ))}
    </nav>
  )
}
