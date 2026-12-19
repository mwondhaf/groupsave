// File routes (src/routes) on TanStack Start in SPA mode: every route renders in the browser,
// so the app shell can be cached by the service worker and opened offline (research R11).
import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  return createRouter({ routeTree, scrollRestoration: true })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
