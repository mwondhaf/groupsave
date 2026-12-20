import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Savings from '../pages/Savings'

export const Route = createFileRoute('/g/$groupId/savings')({
  validateSearch: (s: Record<string, unknown>): { deposit?: number } => ({ deposit: s.deposit === '1' || s.deposit === 1 ? 1 : undefined }),
  component: function SavingsRoute() {
    const { groupId } = Route.useParams()
    return <Savings key={groupId} groupId={groupId} userId={useUserId()} openDeposit={Route.useSearch().deposit === 1} />
  },
})
