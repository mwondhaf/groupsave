import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Votes from '../pages/Votes'

export const Route = createFileRoute('/g/$groupId/votes')({
  component: function VotesRoute() {
    const { groupId } = Route.useParams()
    return <Votes key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
