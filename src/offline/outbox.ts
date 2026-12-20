// Offline outbox (contracts/outbox.md, research R11). Every treasurer write goes through here,
// online or offline, so there is one code path. Items live in IndexedDB and survive restarts.
import { del, entries, get, set } from 'idb-keyval'

export type Op = 'recordPayment' | 'recordEntry' | 'reverseEntry' | 'exitMember' | 'recordSavings' | 'disburseLoan' | 'recordLoanPayment' | 'defaultLoan'
export type Status = 'PENDING' | 'SENDING' | 'REJECTED' | 'SENT_NO_PHOTO'

export interface OutboxItem {
  id: string // = server payment/entry id → retry-safe
  seq: number
  userId: string
  groupId: string
  op: Op
  args: Record<string, unknown>
  photo?: Blob
  recordedAt: string
  status: Status
  error?: string
  attempts: number
  photoAttempts: number
}

export interface Deps {
  send: (op: Op, args: Record<string, unknown>) => Promise<unknown>
  /** Upload a photo, return its storage key. */
  uploadPhoto: (groupId: string, id: string, photo: Blob) => Promise<string>
  currentUserId: () => Promise<string | null>
  isOnline: () => boolean
  onChange?: () => void
}

/** Server rejections carry a stable UPPER_SNAKE code; anything else is treated as a network error. */
export class ApiError extends Error {
  code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

const PREFIX = 'outbox:'
const MAX_PHOTO_ATTEMPTS = 3
let deps: Deps | undefined
let flushing = false
let seq = 0

export function configureOutbox(d: Deps) {
  deps = d
}

const notify = () => deps?.onChange?.()

async function all(): Promise<OutboxItem[]> {
  const rows = await entries<string, OutboxItem>()
  return rows
    .filter(([k]) => String(k).startsWith(PREFIX))
    .map(([, v]) => v)
    .sort((a, b) => a.seq - b.seq)
}

const save = (item: OutboxItem) => set(PREFIX + item.id, item)

export async function enqueue(item: Omit<OutboxItem, 'status' | 'attempts' | 'photoAttempts' | 'seq'>): Promise<void> {
  await save({ ...item, seq: Date.now() * 1000 + (seq++ % 1000), status: 'PENDING', attempts: 0, photoAttempts: 0 })
  notify()
  void flush()
}

export async function list(groupId: string): Promise<OutboxItem[]> {
  return (await all()).filter((i) => i.groupId === groupId)
}

export async function dismiss(id: string): Promise<void> {
  await del(PREFIX + id)
  notify()
}

/** POSSIBLE_DUPLICATE → treasurer confirms → resend with the same id. */
export async function confirm(id: string): Promise<void> {
  const item = await get<OutboxItem>(PREFIX + id)
  if (!item) return
  await save({ ...item, args: { ...item.args, confirmDuplicate: true }, status: 'PENDING', error: undefined })
  notify()
  await flush()
}

export async function flush(): Promise<void> {
  if (!deps || flushing || !deps.isOnline()) return
  flushing = true
  try {
    const userId = await deps.currentUserId()
    if (!userId) return // signed out: keep items until the same user signs in again
    const pending = (await all()).filter((i) => i.userId === userId && i.status !== 'REJECTED' && i.status !== 'SENT_NO_PHOTO')
    const byGroup = new Map<string, OutboxItem[]>()
    for (const i of pending) byGroup.set(i.groupId, [...(byGroup.get(i.groupId) ?? []), i])
    for (const items of byGroup.values()) {
      // FIFO per group; stop the group at the first network error to keep order.
      for (const item of items) {
        if (!(await sendOne(item))) break
      }
    }
  } finally {
    flushing = false
    notify()
  }
}

/** Returns false when the group should stop for now (network trouble). */
async function sendOne(item: OutboxItem): Promise<boolean> {
  const d = deps!
  let args = item.args
  let photoFailed = false
  if (item.photo && !args.receiptKey) {
    try {
      args = { ...args, receiptKey: await d.uploadPhoto(item.groupId, item.id, item.photo) }
    } catch {
      item.photoAttempts += 1
      if (item.photoAttempts < MAX_PHOTO_ATTEMPTS) {
        await save({ ...item, status: 'PENDING' })
        return false
      }
      photoFailed = true // give up on the photo, still record the money
    }
  }
  await save({ ...item, args, status: 'SENDING' })
  try {
    await d.send(item.op, args)
    if (photoFailed) await save({ ...item, args, photo: undefined, status: 'SENT_NO_PHOTO', error: 'PHOTO_NOT_UPLOADED' })
    else await del(PREFIX + item.id)
    return true
  } catch (err) {
    if (err instanceof ApiError) {
      await save({ ...item, args, status: 'REJECTED', error: err.code })
      return true // a rejected item does not block the next one
    }
    await save({ ...item, args, status: 'PENDING', attempts: item.attempts + 1 })
    return false
  }
}

/** Flush on start, when the network returns, when the app becomes visible, and every 30 s. */
export function startOutbox(): () => void {
  const kick = () => void flush()
  const onVisible = () => document.visibilityState === 'visible' && kick()
  window.addEventListener('online', kick)
  document.addEventListener('visibilitychange', onVisible)
  const timer = window.setInterval(kick, 30_000)
  kick()
  return () => {
    window.removeEventListener('online', kick)
    document.removeEventListener('visibilitychange', onVisible)
    window.clearInterval(timer)
  }
}
