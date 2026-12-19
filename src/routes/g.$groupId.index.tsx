import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Register from '../pages/Register'

export const Route = createFileRoute('/g/$groupId/')({
  component: function RegisterRoute() {
    const { groupId } = Route.useParams()
    return <Register key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
