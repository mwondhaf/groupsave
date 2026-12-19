// The new-member guide: the group's own version (edited by a treasurer in Settings) or the standard one.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronLeftIcon } from 'lucide-react'
import Markdown from '@/components/Markdown'
import { publicGuide } from '../server/guide.functions'
import { t } from '../i18n'
import standard from '../content/guide.md?raw'

export const STANDARD_GUIDE = standard

export default function Guide({ groupId }: { groupId?: string }) {
  const q = useQuery({ queryKey: ['guide', groupId], queryFn: () => publicGuide({ data: groupId! }), enabled: !!groupId })
  if (groupId && q.isPending) return <p className="text-muted-foreground">{t('app.loading')}</p>
  return (
    <main className="flex flex-col gap-4">
      <Link to={groupId ? '/g/$groupId' : '/'} params={groupId ? { groupId } : undefined} className="inline-flex items-center gap-1 self-start text-xs tracking-wide text-muted-foreground uppercase">
        <ChevronLeftIcon className="size-4" />{q.data?.name ?? t('guide.app')}
      </Link>
      {q.data && <p className="text-xs tracking-wide text-muted-foreground uppercase">{t('guide.for', { group: q.data.name })}</p>}
      <article className="text-[0.95rem]"><Markdown text={q.data?.guide || standard} /></article>
    </main>
  )
}
