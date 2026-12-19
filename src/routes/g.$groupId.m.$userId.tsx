import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Member from '../pages/Member'

export const Route = createFileRoute('/g/$groupId/m/$userId')({
  component: function MemberRoute() {
    const { groupId, userId } = Route.useParams()
    return <Member key={`${groupId}/${userId}`} groupId={groupId} memberId={userId} userId={useUserId()} />
  },
})
