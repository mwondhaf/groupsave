// Thin layer over the Amplify data client: custom mutations with typed error codes, group loading,
// and receipt uploads, plus the TanStack Query client. Money writes go through the outbox
// (src/offline/outbox.ts); setup actions (rules, invites, roles) go through useCall.
import { generateClient } from 'aws-amplify/data'
import { getCurrentUser } from 'aws-amplify/auth'
import type { Schema } from '../amplify/data/resource'
import type { Entry } from '../amplify/functions/record-entry/rules'
import { ApiError, type Op } from './offline/outbox'
import { enqueue, list as outboxList } from './offline/outbox'
import { t } from './i18n'
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { del, get, set } from 'idb-keyval'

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
  buster: 'register-v2', // bump when the cached data's shape changes (v2: votes, unit trust)
  // The outbox query holds photo Blobs and already lives in IndexedDB: don't copy it into the cache.
  dehydrateOptions: { shouldDehydrateQuery: (q: { queryKey: readonly unknown[]; state: { status: string } }) => q.queryKey[0] !== 'outbox' && q.state.status === 'success' },
}

/** Sign-out on a shared phone: drop the cached registers. */
export async function clearCache() {
  queryClient.clear()
  await persister.removeClient()
}

// Created on first use: generateClient reads the config, so it must run after Amplify.configure.
let _client: ReturnType<typeof generateClient<Schema>> | undefined
const c = () => (_client ??= generateClient<Schema>())
type Mutations = ReturnType<typeof c>['mutations']

const CODE = /^([A-Z][A-Z_]+)(?::\s*(.*))?$/

/** Business errors come back as "CODE" or "CODE: detail"; anything else is network/unknown. */
function toError(errors: readonly { message: string }[]): Error {
  const m = errors[0]?.message ?? ''
  const match = CODE.exec(m)
  return match ? new ApiError(match[1], match[2]) : new Error(m || 'request failed')
}

export async function call<K extends keyof Mutations>(name: K, args: Parameters<Mutations[K]>[0]): Promise<any> {
  const fn = c().mutations[name] as (a: unknown) => Promise<{ data: unknown; errors?: { message: string }[] }>
  const { data, errors } = await fn(args)
  if (errors?.length) throw toError(errors)
  return typeof data === 'string' ? JSON.parse(data) : data
}

/** Used by the outbox. */
export const send = (op: Op, args: Record<string, unknown>) => call(op, args as never)

/** Presigned POST with a 1 MB limit enforced by S3 (research R8). */
export async function uploadPhoto(groupId: string, id: string, photo: Blob): Promise<string> {
  const { key, url, fields } = await call('getReceiptUploadUrl', { groupId, id })
  const form = new FormData()
  for (const [k, v] of Object.entries(fields as Record<string, string>)) form.append(k, v)
  form.append('file', photo)
  const res = await fetch(url, { method: 'POST', body: form })
  if (!res.ok) throw new Error(`upload failed ${res.status}`)
  return key
}

export const receiptUrl = async (groupId: string, receiptKey: string): Promise<string> =>
  (await call('getReceiptUrl', { groupId, receiptKey })).url

export async function currentUserId(): Promise<string | null> {
  try {
    return (await getCurrentUser()).userId
  } catch {
    return null
  }
}

async function all<T>(page: (nextToken?: string | null) => Promise<{ data: T[]; nextToken?: string | null; errors?: unknown[] }>) {
  const out: T[] = []
  let token: string | null | undefined
  do {
    const r = await page(token)
    if (r.errors?.length) throw toError(r.errors as { message: string }[])
    out.push(...r.data)
    token = r.nextToken
  } while (token)
  return out
}

export type Group = Schema['SavingsGroup']['type']
export type Constitution = Schema['ConstitutionVersion']['type']
export type Membership = Schema['Membership']['type']
export type Cycle = Schema['Cycle']['type']
export type Invite = Schema['Invite']['type']
export type LedgerRow = Schema['LedgerEntry']['type'] & Entry
export type Proposal = Schema['Proposal']['type']
export type Vote = Schema['Vote']['type']
export type WithdrawalRequest = Schema['WithdrawalRequest']['type']
export type Approval = Schema['Approval']['type']

export interface Register {
  group: Group
  constitution: Constitution
  members: Membership[]
  cycles: Cycle[]
  entries: LedgerRow[]
  invites: Invite[]
  proposals: Proposal[]
  votes: Vote[]
  withdrawals: WithdrawalRequest[]
  approvals: Approval[]
}

/** Load a group's whole register. */
export async function loadRegister(groupId: string): Promise<Register> {
  const { data: group } = await c().models.SavingsGroup.get({ groupId })
  if (!group) throw new ApiError('NOT_FOUND')
  const [constitution, members, cycles, entries, invites, proposals, votes, withdrawals, approvals] = await Promise.all([
    c().models.ConstitutionVersion.get({ groupId, version: group.constitutionVersion }).then((r) => r.data!),
    all((nextToken) => c().models.Membership.list({ groupId, nextToken, limit: 1000 })),
    all((nextToken) => c().models.Cycle.list({ groupId, nextToken, limit: 1000 })),
    all((nextToken) => c().models.LedgerEntry.entriesByGroup({ groupId }, { nextToken, limit: 1000 })),
    all((nextToken) => c().models.Invite.listInviteByGroupId({ groupId }, { nextToken, limit: 1000 })),
    all((nextToken) => c().models.Proposal.listProposalByGroupId({ groupId }, { nextToken, limit: 1000 })),
    all((nextToken) => c().models.Vote.listVoteByGroupId({ groupId }, { nextToken, limit: 1000 })),
    all((nextToken) => c().models.WithdrawalRequest.listWithdrawalRequestByGroupId({ groupId }, { nextToken, limit: 1000 })),
    all((nextToken) => c().models.Approval.listApprovalByGroupId({ groupId }, { nextToken, limit: 1000 })),
  ])
  return { group, constitution, members, cycles, entries: entries as LedgerRow[], invites, proposals, votes, withdrawals, approvals }
}

/** Groups I belong to, plus email invites waiting for me. */
export async function loadMyGroups(userId: string) {
  const [memberships, invites] = await Promise.all([
    all((nextToken) => c().models.Membership.list({ nextToken, limit: 1000 })),
    all((nextToken) => c().models.Invite.list({ filter: { status: { eq: 'PENDING' } }, nextToken, limit: 1000 })),
  ])
  const mine = memberships.filter((m) => m.userId === userId)
  const groups = await Promise.all(mine.map((m) => c().models.SavingsGroup.get({ groupId: m.groupId }).then((r) => r.data)))
  const inGroup = new Set(mine.map((m) => m.groupId))
  return {
    groups: groups.filter(Boolean) as Group[],
    invites: invites.filter((i) => i.email && !inGroup.has(i.groupId)),
  }
}

/** Queue a money write (offline-safe, retried with the same id until the server answers). */
export async function queueWrite(groupId: string, op: Op, args: Record<string, unknown>, photo?: Blob) {
  const uid = await currentUserId()
  if (!uid) return
  const id = crypto.randomUUID()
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
  return useQuery({ queryKey: ['groups', userId], queryFn: () => loadMyGroups(userId) })
}

/** One custom mutation and its arguments, e.g. { name: 'inviteMember', args: { groupId, role } }. */
type CallVars = { [K in keyof Mutations]: { name: K; args: Parameters<Mutations[K]>[0] } }[keyof Mutations]

/** A setup action (not money: those go through the outbox) that refreshes the group's data after. */
export function useCall(groupId?: string) {
  const qc = useQueryClient()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- handlers return a.json()
  return useMutation<any, Error, CallVars>({
    mutationFn: (v) => call(v.name, v.args as never),
    onSuccess: () => qc.invalidateQueries({ queryKey: groupId ? ['register', groupId] : ['groups'] }),
  })
}
