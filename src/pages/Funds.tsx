// Welfare fund and unit trust on one tab: both are the group's shared safety net.
import GroupNav from './GroupNav'
import Welfare from './Welfare'
import UnitTrust from './UnitTrust'
import { t } from '../i18n'

export default function Funds({ groupId, userId }: { groupId: string; userId: string }) {
  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight">{t('nav.funds')}</h1>
      <Welfare groupId={groupId} userId={userId} />
      <UnitTrust groupId={groupId} userId={userId} />
    </main>
  )
}
