import { createFileRoute } from '@tanstack/react-router'
import Join from '../pages/Join'

export const Route = createFileRoute('/join/$inviteId')({
  validateSearch: (s: Record<string, unknown>) => ({ t: String(s.t ?? '') }),
  component: function JoinRoute() {
    return <Join inviteId={Route.useParams().inviteId} token={Route.useSearch().t} />
  },
})
