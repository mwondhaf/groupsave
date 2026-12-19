// Worker entry: TanStack Start serves the app, server functions and API routes; the Cron Trigger
// (wrangler.jsonc, every 15 min) runs the scheduled jobs.
import handler from '@tanstack/react-start/server-entry'
import { runJobs } from './server/jobs.server'

export default {
  fetch: (request) => handler.fetch(request),
  scheduled(event, _env, ctx) {
    ctx.waitUntil(runJobs(new Date(event.scheduledTime)))
  },
} satisfies ExportedHandler<Env>
