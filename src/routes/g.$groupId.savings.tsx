import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Savings from '../pages/Savings'

export const Route = createFileRoute('/g/$groupId/savings')({
  component: function SavingsRoute() {
    const { groupId } = Route.useParams()
    return <Savings key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
