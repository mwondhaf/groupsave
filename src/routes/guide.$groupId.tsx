import { createFileRoute } from '@tanstack/react-router'
import Guide from '../pages/Guide'

export const Route = createFileRoute('/guide/$groupId')({
  component: function GuideRoute() {
    const { groupId } = Route.useParams()
    return <Guide key={groupId} groupId={groupId} />
  },
})
