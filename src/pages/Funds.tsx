// Welfare fund and unit trust: the group's shared safety net, split into two tabs.
import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import GroupNav from './GroupNav'
import Welfare from './Welfare'
import UnitTrust from './UnitTrust'
import { t } from '../i18n'

export default function Funds({ groupId, userId, initialTab = 'welfare' }: { groupId: string; userId: string; initialTab?: 'welfare' | 'unit-trust' }) {
  const [tab, setTab] = useState<string>(initialTab)
  return (
    <main className="flex flex-col gap-4">
      <GroupNav groupId={groupId} />
      <h1 className="font-serif text-3xl tracking-tight">{t('nav.funds')}</h1>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="welfare">{t('welfare.title')}</TabsTrigger>
          <TabsTrigger value="unit-trust">{t('ut.title')}</TabsTrigger>
        </TabsList>
        <TabsContent value="welfare" className="pt-2"><Welfare groupId={groupId} userId={userId} /></TabsContent>
        <TabsContent value="unit-trust" className="pt-2"><UnitTrust groupId={groupId} userId={userId} /></TabsContent>
      </Tabs>
    </main>
  )
}
