import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Rules from '../pages/Rules'

export const Route = createFileRoute('/g/$groupId/rules')({
  component: function RulesRoute() {
    const { groupId } = Route.useParams()
    return <Rules key={groupId} groupId={groupId} userId={useUserId()} />
  },
})
