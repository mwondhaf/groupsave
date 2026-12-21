// Group navigation: a compact top bar and a bottom feature bar, with the secondary features in a More sheet.
import { Link, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'
import { BookOpenIcon, ChevronRightIcon, EllipsisIcon, HistoryIcon, HomeIcon, LandmarkIcon, LayoutGridIcon, PiggyBankIcon, ScaleIcon, SettingsIcon, VoteIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useRegister } from '../api'
import { useUserId } from '../authClient'
import { t } from '../i18n'

const item = 'flex flex-1 flex-col items-center gap-1 rounded-lg px-2 py-2 text-[0.65rem] font-medium tracking-wide uppercase transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring'
const off = 'text-muted-foreground hover:text-foreground'
const on = 'text-primary'

export default function GroupNav({ groupId }: { groupId: string }) {
  const userId = useUserId()
  const reg = useRegister(groupId).reg
  const [moreOpen, setMoreOpen] = useState(false)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const me = reg?.members.find((m) => m.userId === userId)
  const treasurer = me?.role === 'TREASURER' && me.status !== 'EXITED'
  const base = `/g/${groupId}`
  const openVotes = reg?.proposals.filter((p) => p.status === 'OPEN').length ?? 0

  const primary = [
    { to: '/g/$groupId', label: t('nav.register'), icon: HomeIcon, active: pathname === base },
    { to: '/g/$groupId/savings', label: t('nav.savingsShort'), icon: PiggyBankIcon, active: pathname.startsWith(`${base}/savings`) },
    { to: '/g/$groupId/welfare', label: t('nav.fundsShort'), icon: LandmarkIcon, active: pathname === `${base}/welfare` || pathname === `${base}/unit-trust` },
  ] as const
  const moreActive = pathname.startsWith(base) && !primary.some((p) => p.active)

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        {/* A grid ("all my groups"), not a chevron: users read a chevron as browser Back. */}
        <Link to="/" aria-label={t('groups.title')} title={t('groups.title')} className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground">
          <LayoutGridIcon className="size-5" />
        </Link>
        <span className="min-w-0 flex-1 truncate text-center text-xs font-medium tracking-wide text-muted-foreground uppercase">{reg?.group.name ?? t('nav.group')}</span>
        {treasurer ? (
          <Link to="/g/$groupId/settings" params={{ groupId }} aria-label={t('settings.title')} title={t('settings.title')} className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground">
            <SettingsIcon className="size-5" />
          </Link>
        ) : <span className="size-9 shrink-0" />}
      </div>

      <nav aria-label={t('nav.group')} className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-[640px] items-stretch gap-1 px-3 py-1">
          {primary.map(({ to, label, icon: Icon, active }) => (
            <Link key={to} to={to} params={{ groupId }} className={`${item} ${active ? on : off}`} aria-current={active ? 'page' : undefined}>
              <Icon className="size-5" />
              {label}
            </Link>
          ))}
          <button type="button" onClick={() => setMoreOpen(true)} className={`${item} ${moreActive ? on : off}`} aria-haspopup="dialog" aria-expanded={moreOpen}>
            <EllipsisIcon className="size-5" />
            {t('nav.more')}
          </button>
        </div>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="mx-auto max-h-[85dvh] w-full max-w-[640px] overflow-y-auto rounded-t-2xl">
          <SheetHeader className="px-4 pt-4">
            <SheetTitle className="font-serif text-2xl font-normal">{t('nav.moreTitle')}</SheetTitle>
            <SheetDescription>{reg?.group.name ? t('nav.moreDescription', { group: reg.group.name }) : t('nav.moreSub')}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-1 px-3 pb-4">
            <Link to="/g/$groupId/votes" params={{ groupId }} onClick={() => setMoreOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-muted">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary"><VoteIcon className="size-5" /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 text-sm font-medium">{t('nav.votes')}{openVotes > 0 && <Badge>{openVotes}</Badge>}</span>
                <span className="text-xs text-muted-foreground">{t('nav.votesDesc')}</span>
              </span>
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </Link>
            <Link to="/g/$groupId/history" params={{ groupId }} onClick={() => setMoreOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-muted">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary"><HistoryIcon className="size-5" /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">{t('nav.history')}</span>
                <span className="text-xs text-muted-foreground">{t('nav.historyDesc')}</span>
              </span>
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </Link>
            <Link to="/g/$groupId/rules" params={{ groupId }} onClick={() => setMoreOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-muted">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary"><ScaleIcon className="size-5" /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">{t('nav.rules')}</span>
                <span className="text-xs text-muted-foreground">{t('nav.rulesDesc')}</span>
              </span>
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </Link>
            {treasurer && (
              <Link to="/g/$groupId/settings" params={{ groupId }} onClick={() => setMoreOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-muted">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary"><SettingsIcon className="size-5" /></span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">{t('settings.title')}</span>
                  <span className="text-xs text-muted-foreground">{t('nav.settingsDesc')}</span>
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            )}
            <Link to="/guide/$groupId" params={{ groupId }} onClick={() => setMoreOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-muted">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary"><BookOpenIcon className="size-5" /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">{t('guide.title')}</span>
                <span className="text-xs text-muted-foreground">{t('nav.guideDesc')}</span>
              </span>
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
