// Thin layer over the one `rpc` server function: typed actions with error codes, receipt uploads,
// and the TanStack Query client. Money writes go through the outbox (src/offline/outbox.ts);
// setup actions (rules, invites, roles) go through useCall.
import type { actions } from './server/actions.server'
import { rpc } from './server/rpc.functions'
import type { MyGroups, Register } from './types'
import { ApiError, type Op } from './offline/outbox'
import { enqueue, list as outboxList } from './offline/outbox'
import { cachedUser } from './authClient'
import { setCurrency, t } from './i18n'
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { del, get, set } from 'idb-keyval'

export type * from './types'
const WEEK = 7 * 24 * 3600_000
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: WEEK, // keep cached registers as long as they are persisted
      retry: (n, err) => !(err instanceof ApiError) && n < 3, // business errors won't fix themselves
    },
  },
})

/** Last-loaded data survives reloads and offline starts (FR-022), in IndexedDB. */
export const persister = createAsyncStoragePersister({
  storage: { getItem: (k) => get<string>(k), setItem: (k, v) => set(k, v), removeItem: (k) => del(k) },
  key: 'groupsave.cache',
})
export const persistOptions = {
  persister,
  maxAge: WEEK,
  buster: 'cf-v2', // bump when the cached data's shape changes (cf-v2: savings and loans)
  // The outbox query holds photo Blobs and already lives in IndexedDB: don't copy it into the cache.
  dehydrateOptions: { shouldDehydrateQuery: (q: { queryKey: readonly unknown[]; state: { status: string } }) => q.queryKey[0] !== 'outbox' && q.state.status === 'success' },
}

/** Sign-out on a shared phone: drop the cached registers. */
export async function clearCache() {
  queryClient.clear()
  await persister.removeClient()
}

type Actions = typeof actions
type Name = keyof Actions
type Result<K extends Name> = Awaited<ReturnType<Actions[K]>>

const CODE = /^([A-Z][A-Z_]+)(?::\s*(.*))?$/
/** Codes the outbox must retry, not reject: sign-in lapsed, or another write won the race. */
const TRANSIENT = new Set(['UNAUTHENTICATED', 'BUSY'])

/** Business errors come back as "CODE" or "CODE: detail"; anything else is network/unknown. */
function toError(err: unknown): Error {
  const m = err instanceof Error ? err.message : String(err)
  const match = CODE.exec(m)
  if (!match) return err instanceof Error ? err : new Error(m)
  return TRANSIENT.has(match[1]) ? Object.assign(new Error(m), { code: match[1] }) : new ApiError(match[1], match[2])
}

export async function call<K extends Name>(name: K, args: Parameters<Actions[K]>[0]): Promise<Result<K>> {
  try {
    return (await rpc({ data: { name, args } })) as Result<K>
  } catch (err) {
    throw toError(err)
  }
}

/** Used by the outbox. */
export const send = (op: Op, args: Record<string, unknown>) => call(op, args)

/** PUT to the Worker, which checks the role, type and 1 MB limit (research R8). 409 = already there. */
export async function uploadPhoto(groupId: string, id: string, photo: Blob): Promise<string> {
  const res = await fetch(`/api/receipts/${encodeURIComponent(id)}?groupId=${encodeURIComponent(groupId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'image/jpeg' },
    body: photo,
  })
  if (!res.ok && res.status !== 409) throw new Error(`upload failed ${res.status}`)
  return ((await res.json()) as { key: string }).key
}

/** Same-origin URL; the session cookie authorizes it. */
export const receiptUrl = async (groupId: string, receiptKey: string): Promise<string> =>
  `/api/receipts/${encodeURIComponent(receiptKey.split('/').pop()!.replace(/\.jpg$/, ''))}?groupId=${encodeURIComponent(groupId)}`

export const currentUserId = async (): Promise<string | null> => cachedUser()?.id ?? null

export const loadRegister = (groupId: string): Promise<Register> => call('getRegister', { groupId })
export const loadMyGroups = (): Promise<MyGroups> => call('getMyGroups', {})

/** crypto.randomUUID only exists on https/localhost; plain http on a LAN IP (dev on a phone) lacks it. */
function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // variant
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** Queue a money write (offline-safe, retried with the same id until the server answers). */
export async function queueWrite(groupId: string, op: Op, args: Record<string, unknown>, photo?: Blob) {
  const uid = await currentUserId()
  if (!uid) return
  const id = uuid()
  const recordedAt = new Date().toISOString()
  await enqueue({ id, userId: uid, groupId, op, args: { id, groupId, recordedAt, ...args }, photo, recordedAt })
}

/** User-facing text for any error; business codes map to error.* strings. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) return t(`error.${err.code}`, { detail: err.message === err.code ? '' : err.message })
  console.error(err) // unexpected: keep the raw error for debugging
  return t('error.UNKNOWN')
}

/** Register + this group's outbox, refreshed every 30 s (research R7: polling, not subscriptions). */
export function useRegister(groupId: string) {
  const qc = useQueryClient()
  const reg = useQuery({ queryKey: ['register', groupId], queryFn: () => loadRegister(groupId), refetchInterval: 30_000 })
  setCurrency(reg.data?.group.currency)
  const outbox = useQuery({ queryKey: ['outbox', groupId], queryFn: () => outboxList(groupId), networkMode: 'always' })
  // Showing cached data: offline (query paused) or the last refresh failed.
  const stale = !!reg.data && (reg.fetchStatus === 'paused' || reg.isRefetchError)
  return {
    reg: reg.data,
    offlineSince: stale ? new Date(reg.dataUpdatedAt).toISOString() : undefined,
    outbox: outbox.data ?? [],
    error: reg.error && !reg.data ? errorText(reg.error) : undefined,
    reload: () => qc.invalidateQueries({ queryKey: ['register', groupId] }),
  }
}

export function useMyGroups(userId: string) {
  return useQuery({ queryKey: ['groups', userId], queryFn: loadMyGroups })
}

/** One action and its arguments, e.g. { name: 'inviteMember', args: { groupId, role } }. */
type CallVars = { [K in Name]: { name: K; args: Parameters<Actions[K]>[0] } }[Name]

/** A setup action (not money: those go through the outbox) that refreshes the group's data after. */
export function useCall(groupId?: string) {
  const qc = useQueryClient()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- handlers return a.json()
  return useMutation<any, Error, CallVars>({
    mutationFn: (v) => call(v.name, v.args),
    onSuccess: () => qc.invalidateQueries({ queryKey: groupId ? ['register', groupId] : ['groups'] }),
  })
}
