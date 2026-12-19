// Receipt photos in R2 (research R8). PUT: a treasurer uploads once (≤ 1 MB JPEG, never replaced).
// GET: any member of the group views it. The Worker is the only path to the bucket.
import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { one } from '../server/db.server'
import { RuleError } from '../server/rules'
import { requireUser } from '../server/session.server'

const MAX = 1_048_576
const ID = /^[A-Za-z0-9-]{8,64}$/

async function access(request: Request, id: string) {
  const groupId = new URL(request.url).searchParams.get('groupId') ?? ''
  if (!ID.test(id) || !ID.test(groupId)) return { error: new Response('bad request', { status: 400 }) }
  let sub: string
  try {
    sub = (await requireUser(request.headers)).sub
  } catch (err) {
    if (err instanceof RuleError) return { error: new Response('sign in', { status: 401 }) }
    throw err
  }
  const member = await one<{ role: string; status: string }>('SELECT role, status FROM membership WHERE group_id = ? AND user_id = ?', groupId, sub)
  if (!member) return { error: new Response('forbidden', { status: 403 }) }
  return { key: `receipts/${groupId}/${id}.jpg`, member }
}

export const Route = createFileRoute('/api/receipts/$id')({
  server: {
    handlers: {
      PUT: async ({ request, params }) => {
        const a = await access(request, params.id)
        if (a.error) return a.error
        if (a.member.role !== 'TREASURER' || a.member.status === 'EXITED') return new Response('forbidden', { status: 403 })
        if (request.headers.get('content-type') !== 'image/jpeg') return new Response('jpeg only', { status: 415 })
        const declared = Number(request.headers.get('content-length') ?? NaN)
        if (!(declared > 0 && declared <= MAX)) return new Response('too large', { status: 413 })
        if (await env.RECEIPTS.head(a.key)) return Response.json({ key: a.key }, { status: 409 }) // a photo is never swapped
        const body = await request.arrayBuffer() // bounded by the length check above
        if (body.byteLength > MAX) return new Response('too large', { status: 413 })
        await env.RECEIPTS.put(a.key, body, { httpMetadata: { contentType: 'image/jpeg' } })
        return Response.json({ key: a.key }, { status: 201 })
      },
      GET: async ({ request, params }) => {
        const a = await access(request, params.id)
        if (a.error) return a.error
        const obj = await env.RECEIPTS.get(a.key)
        if (!obj) return new Response('not found', { status: 404 })
        return new Response(obj.body, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' } })
      },
    },
  },
})
