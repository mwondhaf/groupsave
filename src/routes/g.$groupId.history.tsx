import { createFileRoute } from '@tanstack/react-router'
import History from '../pages/History'

export const Route = createFileRoute('/g/$groupId/history')({
  component: function HistoryRoute() {
    const { groupId } = Route.useParams()
    return <History key={groupId} groupId={groupId} />
  },
})
