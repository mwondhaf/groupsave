import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Settings from '../pages/Settings'

export const Route = createFileRoute('/g/$groupId/settings')({
  component: function SettingsRoute() {
    const { groupId } = Route.useParams()
    return <Settings key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
