import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Welfare from '../pages/Welfare'

export const Route = createFileRoute('/g/$groupId/welfare')({
  component: function WelfareRoute() {
    const { groupId } = Route.useParams()
    return <Welfare key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
