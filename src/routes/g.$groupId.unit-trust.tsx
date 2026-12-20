import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Funds from '../pages/Funds'

// Old bookmarks to the unit-trust tab open the unit-trust tab of the combined funds page.
export const Route = createFileRoute('/g/$groupId/unit-trust')({
  component: function UnitTrustRoute() {
    const { groupId } = Route.useParams()
    return <Funds key={groupId} groupId={groupId} userId={useUserId()} initialTab="unit-trust" />
  },
})
