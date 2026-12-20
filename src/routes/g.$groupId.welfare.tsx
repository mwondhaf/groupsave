import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Funds from '../pages/Funds'

export const Route = createFileRoute('/g/$groupId/welfare')({
  component: function WelfareRoute() {
    const { groupId } = Route.useParams()
    return <Funds key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
