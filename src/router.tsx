// Routes (TanStack Router). Hash history: invite links (#/join/<id>?t=<token>) and deep links work
// on any static host without rewrite rules, and offline from the PWA cache.
import { createHashHistory, createRootRouteWithContext, createRoute, createRouter, Outlet } from '@tanstack/react-router'
import Groups from './pages/Groups'
import Join from './pages/Join'
import Register from './pages/Register'
import Rules from './pages/Rules'
import UnitTrust from './pages/UnitTrust'
import Votes from './pages/Votes'
import Welfare from './pages/Welfare'

const root = createRootRouteWithContext<{ userId: string }>()({ component: Outlet })

const groups = createRoute({
  getParentRoute: () => root,
  path: '/',
  component: () => <Groups userId={groups.useRouteContext().userId} />,
})

const join = createRoute({
  getParentRoute: () => root,
  path: '/join/$inviteId',
  validateSearch: (s: Record<string, unknown>) => ({ t: String(s.t ?? '') }),
  component: () => <Join inviteId={join.useParams().inviteId} token={join.useSearch().t} />,
})

const register = createRoute({
  getParentRoute: () => root,
  path: '/g/$groupId',
  component: function RegisterRoute() {
    const { groupId } = register.useParams()
    return <Register key={groupId} groupId={groupId} userId={register.useRouteContext().userId} />
  },
})

const rules = createRoute({
  getParentRoute: () => root,
  path: '/g/$groupId/rules',
  component: function RulesRoute() {
    const { groupId } = rules.useParams()
    return <Rules key={groupId} groupId={groupId} userId={rules.useRouteContext().userId} />
  },
})

/** A page under /g/$groupId that takes the group and the signed-in user. */
function groupPage(path: string, Page: (p: { groupId: string; userId: string }) => React.ReactNode) {
  const route = createRoute({
    getParentRoute: () => root,
    path: `/g/$groupId/${path}`,
    component: function GroupPage() {
      const { groupId } = route.useParams()
      return <Page key={groupId} groupId={groupId} userId={route.useRouteContext().userId} />
    },
  })
  return route
}
const welfare = groupPage('welfare', Welfare)
const votes = groupPage('votes', Votes)
const unitTrust = groupPage('unit-trust', UnitTrust)

export const router = createRouter({
  routeTree: root.addChildren([groups, join, register, rules, welfare, votes, unitTrust]),
  history: createHashHistory(),
  context: { userId: '' }, // set by <RouterProvider context> once signed in
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
