import { beforeEach, describe, expect, it, vi } from 'vitest'

// In-memory stand-in for IndexedDB.
const store = new Map<string, unknown>()
vi.mock('idb-keyval', () => ({
  get: async (k: string) => store.get(k),
  set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)),
  del: async (k: string) => void store.delete(k),
  entries: async () => [...store.entries()],
}))

const { ApiError, configureOutbox, confirm, enqueue, flush, list } = await import('../src/offline/outbox')

const sent: { op: string; args: Record<string, unknown> }[] = []
let online = true
let user: string | null = 'u1'
let send: (op: string, args: Record<string, unknown>) => Promise<unknown>

const item = (id: string, groupId = 'g', userId = 'u1') => ({
  id, groupId, userId, op: 'recordPayment' as const, args: { id, groupId }, recordedAt: '2027-01-01T00:00:00Z',
})

beforeEach(() => {
  store.clear()
  sent.length = 0
  online = false // enqueue without auto-flush; each test flushes explicitly
  user = 'u1'
  send = async (op, args) => void sent.push({ op, args })
  configureOutbox({
    send: (op, args) => send(op, args),
    uploadPhoto: async (g, id) => `receipts/${g}/${id}.jpg`,
    currentUserId: async () => user,
    isOnline: () => online,
  })
})

describe('outbox (contracts/outbox.md)', () => {
  it('sends FIFO per group and removes sent items', async () => {
    await enqueue(item('a'))
    await enqueue(item('b'))
    online = true
    await flush()
    expect(sent.map((s) => s.args.id)).toEqual(['a', 'b'])
    expect(await list('g')).toEqual([])
  })

  it('a rejected item stays visible and does not block the next', async () => {
    send = async (op, args) => {
      if (args.id === 'a') throw new ApiError('DUPLICATE_TXN')
      sent.push({ op, args })
    }
    await enqueue(item('a'))
    await enqueue(item('b'))
    online = true
    await flush()
    expect(sent.map((s) => s.args.id)).toEqual(['b'])
    const [rejected] = await list('g')
    expect(rejected).toMatchObject({ id: 'a', status: 'REJECTED', error: 'DUPLICATE_TXN' })
  })

  it('network error keeps the item and stops the group to preserve order', async () => {
    let fail = true
    send = async (op, args) => {
      if (fail) throw new TypeError('Failed to fetch')
      sent.push({ op, args })
    }
    await enqueue(item('a'))
    await enqueue(item('b'))
    online = true
    await flush()
    expect(sent).toEqual([])
    expect((await list('g')).map((i) => [i.id, i.status, i.attempts])).toEqual([['a', 'PENDING', 1], ['b', 'PENDING', 0]])
    fail = false
    await flush()
    expect(sent.map((s) => s.args.id)).toEqual(['a', 'b']) // same ids resent → server returns existing
  })

  it('confirm resends a possible duplicate with confirmDuplicate', async () => {
    send = async (op, args) => {
      if (!args.confirmDuplicate) throw new ApiError('POSSIBLE_DUPLICATE')
      sent.push({ op, args })
    }
    await enqueue(item('a'))
    online = true
    await flush()
    expect((await list('g'))[0].status).toBe('REJECTED')
    await confirm('a')
    expect(sent[0].args).toMatchObject({ id: 'a', confirmDuplicate: true })
  })

  it("does not send another user's items, and waits while signed out", async () => {
    await enqueue(item('mine'))
    await enqueue(item('theirs', 'g', 'u2'))
    online = true
    user = null
    await flush()
    expect(sent).toEqual([])
    user = 'u1'
    await flush()
    expect(sent.map((s) => s.args.id)).toEqual(['mine'])
  })

  it('uploads the photo first and passes the receipt key', async () => {
    await enqueue({ ...item('p'), photo: new Blob(['x']) })
    online = true
    await flush()
    expect(sent[0].args.receiptKey).toBe('receipts/g/p.jpg')
  })
})
