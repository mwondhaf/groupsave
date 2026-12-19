import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import UnitTrust from '../pages/UnitTrust'

export const Route = createFileRoute('/g/$groupId/unit-trust')({
  component: function UnitTrustRoute() {
    const { groupId } = Route.useParams()
    return <UnitTrust key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
