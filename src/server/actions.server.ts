// Every user action (contracts/server-functions.md). Same rules (./rules.ts), same error codes; writes are queued on a Tx and committed in one D1
// batch behind the group write guard (./db.server.ts), so an action is all-or-nothing.
import { env } from 'cloudflare:workers'
import type { Approval, Constitution, Cycle, Group, Invite, LedgerRow, Loan, LoanSeconder, Membership, MyGroups, Proposal, Register, Vote, WithdrawalRequest } from '../types'
import { all, one, writeGroup, type Tx } from './db.server'
import { CURRENCIES } from '../i18n'
import {
  allocatePayment, approvalsCount, checkRecordedAt, cycleDates, cyclesWithoutPayoutTo, decide, drawOrder,
  eligibleAt, exitStatus, fineToReverse, groupHasRoom, investedThisCycle, isReversed, isYearOld,
  METHODS, MIN_MEMBERS, nextRecipient, normaliseTxnId, owes, ownPaidThisCycle, payoutAllowed,
  hasStarted, OFFSET, possibleCashDuplicate, readmitStatus, swapOrder, pot, PROPOSAL_KINDS, proposalError, proposalUsed, refundDue, roleChangeError,
  RuleError, RULE_FIELDS, shortfall, txnRequired, utLockReason, utValue, VOTE_DAYS, welfare,
  addMonths, allocateInterest, defaultSeizures, freeSavings, loanFloat, loanInterestTotal, loanOpenStatus, loanOverdue, loanSecondersNeeded, loanTotals,
  pledgedSavings, savingsBalance, savingsPool, MAX_INTEREST_BP, MAX_LOAN_MONTHS,
  type Role,
} from './rules'
import type { Caller } from './session.server'

export type Args = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- validated field by field below

const ROLES: Role[] = ['MEMBER', 'TREASURER', 'SIGNATORY']
const FREQUENCIES = ['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY']
const ID = /^[A-Za-z0-9-]{8,64}$/
const now = () => new Date()

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// ---------- loading ----------

async function loadGroup(groupId: string) {
  const group = await one<Group>('SELECT * FROM savings_group WHERE group_id = ?', checkId(groupId))
  if (!group) throw new RuleError('NOT_FOUND')
  const [constitution, members] = await Promise.all([
    one<Constitution>('SELECT * FROM constitution_version WHERE group_id = ? AND version = ?', groupId, group.constitutionVersion),
    all<Membership>('SELECT * FROM membership WHERE group_id = ?', groupId),
  ])
  if (!constitution) throw new RuleError('NOT_FOUND', 'constitution')
  return { group, constitution, members }
}

// ponytail: loads the whole group ledger per write — fine for pilot groups (hundreds of entries);
// keep running balances on savings_group if a group's ledger grows into the tens of thousands.
const loadEntries = (groupId: string) =>
  all<LedgerRow>('SELECT * FROM ledger_entry WHERE group_id = ? ORDER BY recorded_at, id', groupId)

const loadCycles = (groupId: string) => all<Cycle>('SELECT * FROM cycle WHERE group_id = ? ORDER BY number', groupId)

function requireRole<M extends { userId: string; role: string; status: string }>(members: M[], sub: string, roles: Role[]): M {
  const m = members.find((x) => x.userId === sub && x.status !== 'EXITED')
  if (!m || !roles.includes(m.role as Role)) throw new RuleError('FORBIDDEN')
  return m
}

function int(v: unknown, name: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new RuleError('VALIDATION', name)
  return v as number
}

function checkId(id: unknown): string {
  if (typeof id !== 'string' || !ID.test(id)) throw new RuleError('VALIDATION', 'id')
  return id
}

// ---------- transaction-id uniqueness (research R4) ----------

/** Claim a transaction id for this payment; DUPLICATE_TXN if another live payment holds it. */
async function claimTxn(tx: Tx, groupId: string, method: string, txnId: string, paymentId: string) {
  const held = await one<{ paymentId: string }>(
    'SELECT payment_id FROM txn_ref WHERE group_id = ? AND payment_method = ? AND transaction_id = ?', groupId, method, txnId,
  )
  if (held) {
    if (held.paymentId === paymentId) return
    throw new RuleError('DUPLICATE_TXN')
  }
  // The primary key settles a race between two treasurers: the loser re-runs and lands above.
  tx.insert('txn_ref', { groupId, paymentMethod: method, transactionId: txnId, paymentId })
}

function paymentFields(a: Args) {
  const method = String(a.paymentMethod ?? '')
  if (!METHODS.includes(method as never)) throw new RuleError('VALIDATION', 'paymentMethod')
  const txn = a.transactionId ? normaliseTxnId(String(a.transactionId)) : null
  if (txnRequired(method) && !txn) throw new RuleError('TXN_REQUIRED')
  return { method, txn }
}

async function checkReceiptKey(groupId: string, id: string, key: unknown) {
  if (key == null || key === '') return null
  if (key !== `receipts/${groupId}/${id}.jpg`) throw new RuleError('VALIDATION', 'receiptKey')
  if (!(await env.RECEIPTS.head(key))) return null // upload never arrived: keep the money, drop the photo
  return key as string
}

// ---------- constitution versions (constitution III: rules are versioned data) ----------

const latestConstitution = async (groupId: string) =>
  (await one<Constitution>('SELECT * FROM constitution_version WHERE group_id = ? ORDER BY version DESC LIMIT 1', groupId))!

/**
 * A passed rule change: a new version on top of the latest one, effective from the next cycle
 * (FR-004). Before cycle 1 it applies at once. openNextCycle switches to it when that cycle opens.
 */
async function addVersion(tx: Tx, group: Group, changes: Record<string, unknown>) {
  const { createdAt: _c, ...latest } = await latestConstitution(group.groupId)
  const version = latest.version + 1
  const started = hasStarted(group)
  // Between rounds there is no open cycle: the change applies to the next cycle the treasurer starts.
  const last = started && !group.currentCycle
    ? await one<{ n: number | null }>('SELECT MAX(number) AS n FROM cycle WHERE group_id = ?', group.groupId)
    : null
  const effectiveFromCycle = group.currentCycle ? group.currentCycle + 1 : started ? (last?.n ?? 0) + 1 : 1
  tx.insert('constitution_version', { ...latest, ...changes, version, effectiveFromCycle })
  if (!started) tx.update('savings_group', { groupId: group.groupId }, { constitutionVersion: version })
  return version
}

/** Methods only for money that actually leaves or enters someone's hands. */
const MOVES_MONEY = ['PAYOUT', 'REFUND', 'WELFARE_OUT', 'UT_DEPOSIT', 'UT_WITHDRAWAL']

function parsePayload(v: unknown): Record<string, unknown> {
  const p = typeof v === 'string' ? JSON.parse(v) : v
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new RuleError('VALIDATION', 'payload')
  return { ...(p as Record<string, unknown>) }
}

/**
 * How a new member joins. Before any payout in the current rotation they wait for the next one;
 * after a payout they join now, pay from the open cycle, and take a turn at the end of the order.
 */
async function joinPlan(group: Group, userId: string) {
  if (!group.currentCycle) return { status: 'ACTIVE' as const, joinedCycle: null as number | null, order: null as string[] | null, latest: null as Omit<Constitution, 'createdAt'> | null }
  const cycles = await loadCycles(group.groupId)
  const afterPayout = cycles.some((c) => c.rotation === group.rotation && c.status === 'COMPLETE')
  if (!afterPayout) return { status: 'WAITING' as const, joinedCycle: null as number | null, order: null as string[] | null, latest: null as Omit<Constitution, 'createdAt'> | null }
  const { createdAt: _c, ...latest } = await latestConstitution(group.groupId)
  const order = (latest.payoutOrder ?? []).filter(Boolean) as string[]
  if (!order.includes(userId)) order.push(userId)
  return { status: 'ACTIVE' as const, joinedCycle: group.currentCycle as number | null, order, latest }
}

function applyJoinPlan(tx: Tx, group: Group, plan: Awaited<ReturnType<typeof joinPlan>>) {
  if (!plan.order || !plan.latest || !group.currentCycle) return
  const latest = plan.latest
  const pending = latest.version !== group.constitutionVersion // a rule change waits for the next cycle: keep its start
  const version = latest.version + 1
  tx.insert('constitution_version', { ...latest, version, payoutOrder: plan.order, effectiveFromCycle: pending ? latest.effectiveFromCycle : group.currentCycle })
  if (!pending) tx.update('savings_group', { groupId: group.groupId }, { constitutionVersion: version })
  for (const [i, id] of plan.order.entries()) tx.update('membership', { groupId: group.groupId, userId: id }, { payoutPosition: i + 1 })
}

// ---------- actions ----------

type Action = (a: Args, caller: Caller) => Promise<unknown>

export const actions = {
  // ----- reads -----

  async getMyGroups(_a, caller): Promise<MyGroups> {
    const [groups, invites] = await Promise.all([
      all<Group & { role: string }>(
        `SELECT g.*, m.role FROM membership m JOIN savings_group g ON g.group_id = m.group_id
         WHERE m.user_id = ? ORDER BY g.name`, caller.sub,
      ),
      all<Invite>(
        `SELECT * FROM invite WHERE email = ? AND status = 'PENDING' AND expires_at > ?
         AND group_id NOT IN (SELECT group_id FROM membership WHERE user_id = ?)`, caller.email, now().toISOString(), caller.sub,
      ),
    ])
    return { groups, invites }
  },

  async getRegister(a, caller): Promise<Register> {
    const { group, constitution, members } = await loadGroup(a.groupId)
    // Any member, including one who has exited (they still see their history and any refund due).
    const me = members.find((m) => m.userId === caller.sub)
    if (!me) throw new RuleError('FORBIDDEN')
    const g = group.groupId
    const [cycles, entries, invites, proposals, votes, withdrawals, approvals, loans, loanSeconders] = await Promise.all([
      loadCycles(g),
      loadEntries(g),
      me.role === 'TREASURER' && me.status !== 'EXITED' ? all<Invite>('SELECT * FROM invite WHERE group_id = ? ORDER BY created_at', g) : [],
      all<Proposal>('SELECT * FROM proposal WHERE group_id = ? ORDER BY created_at', g),
      all<Vote>('SELECT * FROM vote WHERE group_id = ?', g),
      all<WithdrawalRequest>('SELECT * FROM withdrawal_request WHERE group_id = ? ORDER BY created_at', g),
      all<Approval>('SELECT * FROM approval WHERE group_id = ?', g),
      all<Loan>('SELECT * FROM savings_loan WHERE group_id = ? ORDER BY created_at', g),
      all<LoanSeconder>('SELECT * FROM loan_seconder WHERE group_id = ?', g),
    ])
    const { writeSeq: _w, ...publicGroup } = group as Group & { writeSeq?: number }
    return { group: publicGroup, constitution, members, cycles, entries, invites, proposals, votes, withdrawals, approvals, loans, loanSeconders }
  },

  async setLocale(a, caller) {
    const locale = a.locale === 'lg' ? 'lg' : 'en'
    await env.DB.prepare('UPDATE "user" SET locale = ? WHERE id = ?').bind(locale, caller.sub).run()
    return { locale }
  },

  // ----- group setup (US1) -----

  async createGroup(a, caller) {
    const name = String(a.name ?? '').trim()
    const displayName = String(a.displayName ?? '').trim()
    if (!name || !displayName) throw new RuleError('VALIDATION', 'name')
    if (!FREQUENCIES.includes(a.frequency)) throw new RuleError('VALIDATION', 'frequency')
    const currency = a.currency ?? 'UGX'
    if (!(CURRENCIES as readonly string[]).includes(currency)) throw new RuleError('VALIDATION', 'currency')
    const constitution = {
      version: 1,
      contributionAmount: int(a.contributionAmount, 'contributionAmount', 1),
      frequency: a.frequency,
      deadlineDayOffset: int(a.deadlineDayOffset, 'deadlineDayOffset', 0, 30),
      lateFine: int(a.lateFine, 'lateFine'),
      welfareLevy: int(a.welfareLevy, 'welfareLevy'),
      signatoriesRequired: int(a.signatoriesRequired, 'signatoriesRequired', 2, 3),
      investedPercent: 0,
      exitRules: a.exitRules ? String(a.exitRules) : null,
      effectiveFromCycle: 1,
    }
    const groupId = crypto.randomUUID()
    return writeGroup(null, async (tx) => {
      tx.insert('savings_group', { groupId, name, currency, phase: 'FOUNDATION', startedAt: now().toISOString(), constitutionVersion: 1, rotation: 1, rotationsCompleted: 0 })
      tx.insert('constitution_version', { groupId, ...constitution })
      tx.insert('membership', { groupId, userId: caller.sub, displayName, email: caller.email, role: 'TREASURER', status: 'ACTIVE' })
      return { groupId }
    })
  },

  async inviteMember(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const role = a.role as Role
      if (!ROLES.includes(role)) throw new RuleError('VALIDATION', 'role')
      if (role === 'TREASURER') {
        const err = roleChangeError(members, '__invitee__', 'TREASURER')
        if (err) throw new RuleError(err)
      }
      if (!groupHasRoom(members)) throw new RuleError('GROUP_FULL')
      const email = a.email ? String(a.email).trim().toLowerCase() : null
      const id = crypto.randomUUID()
      const token = randomToken()
      tx.insert('invite', {
        id, groupId: group.groupId, groupName: group.name, email, token, role, status: 'PENDING',
        expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
      })
      return { id, link: `/join/${id}?t=${token}` }
    })
  },

  /** A member without the app (no email): the treasurer records for them, and votes on their behalf. */
  async addMember(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      if (!groupHasRoom(members)) throw new RuleError('GROUP_FULL')
      const displayName = String(a.displayName ?? '').trim().slice(0, 60)
      if (!displayName) throw new RuleError('VALIDATION', 'displayName')
      const phone = String(a.phone ?? '').replace(/[^\d+ ]/g, '').trim().slice(0, 20) || null
      const userId = crypto.randomUUID()
      const at = now().toISOString()
      // ponytail: an account no one can sign in to (.invalid never receives mail); linking it to a real email later is not built yet.
      tx.raw('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)', userId, displayName, `${userId}@no-app.invalid`, at, at)
      const plan = await joinPlan(group, userId)
      tx.insert('membership', {
        groupId: group.groupId, userId, displayName, email: null, phone, role: 'MEMBER', status: plan.status,
        joinedCycle: plan.joinedCycle, payoutPosition: plan.order ? plan.order.indexOf(userId) + 1 : null,
      })
      applyJoinPlan(tx, group, plan)
      return { userId, status: plan.status }
    })
  },

  async acceptInvite(a, caller) {
    const found = await one<Invite>('SELECT * FROM invite WHERE id = ?', checkId(a.inviteId))
    if (!found || found.token !== a.token) throw new RuleError('NOT_FOUND')
    return writeGroup(found.groupId, async (tx) => {
      const invite = (await one<Invite>('SELECT * FROM invite WHERE id = ?', found.id))!
      const { group, members } = await loadGroup(invite.groupId)
      if (members.some((m) => m.userId === caller.sub)) return { groupId: group.groupId } // already in
      if (invite.status === 'ACCEPTED') throw new RuleError('INVITE_USED')
      if (invite.status === 'EXPIRED' || invite.expiresAt < now().toISOString()) throw new RuleError('INVITE_EXPIRED')
      if (invite.email && invite.email !== caller.email) throw new RuleError('WRONG_EMAIL')
      if (!groupHasRoom(members)) throw new RuleError('GROUP_FULL')
      if (invite.role === 'TREASURER') {
        const err = roleChangeError(members, caller.sub, 'TREASURER')
        if (err) throw new RuleError(err)
      }
      const displayName = String(a.displayName ?? '').trim()
      if (!displayName) throw new RuleError('VALIDATION', 'displayName')
      const plan = await joinPlan(group, caller.sub)
      tx.insert('membership', {
        groupId: group.groupId, userId: caller.sub, displayName, email: caller.email, role: invite.role, status: plan.status,
        joinedCycle: plan.joinedCycle, payoutPosition: plan.order ? plan.order.indexOf(caller.sub) + 1 : null,
      })
      applyJoinPlan(tx, group, plan)
      tx.update('invite', { id: invite.id }, { status: 'ACCEPTED' })
      return { groupId: group.groupId, status: plan.status }
    })
  },

  async assignRole(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      // After cycle 1, roles change only through a passed ROLE_CHANGE vote (applied in `vote`).
      if (hasStarted(group)) throw new RuleError('NOT_APPROVED')
      const role = a.role as Role
      if (!ROLES.includes(role) || !members.some((m) => m.userId === a.userId)) throw new RuleError('VALIDATION', 'role')
      if (role !== 'MEMBER' && !members.find((m) => m.userId === a.userId)?.email) throw new RuleError('VALIDATION', 'a member without the app can only be a member')
      const err = roleChangeError(members, a.userId, role)
      if (err) throw new RuleError(err)
      tx.update('membership', { groupId: group.groupId, userId: a.userId }, { role })
      return { ok: true }
    })
  },

  async setGroupName(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const name = String(a.name ?? '').trim().slice(0, 80)
      if (!name) throw new RuleError('VALIDATION', 'name')
      tx.update('savings_group', { groupId: group.groupId }, { name })
      return { name }
    })
  },

  async setCurrency(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const currency = String(a.currency ?? '')
      if (!(CURRENCIES as readonly string[]).includes(currency)) throw new RuleError('VALIDATION', 'currency')
      if (currency !== group.currency) {
        const entries = await loadEntries(group.groupId)
        if (entries.length) throw new RuleError('LOCKED', 'currency cannot change after payments are recorded')
        tx.update('savings_group', { groupId: group.groupId }, { currency })
      }
      return { currency }
    })
  },

  /** Edit the group's rules before the first cycle; after the start they change by vote (Settings opens it). */
  async updateRules(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      if (hasStarted(group)) throw new RuleError('NOT_APPROVED')
      const changes: Record<string, unknown> = {
        contributionAmount: int(a.contributionAmount, 'contributionAmount', 1),
        frequency: String(a.frequency ?? ''),
        deadlineDayOffset: int(a.deadlineDayOffset, 'deadlineDayOffset', 0, 30),
        lateFine: int(a.lateFine, 'lateFine'),
        welfareLevy: int(a.welfareLevy, 'welfareLevy'),
        signatoriesRequired: int(a.signatoriesRequired, 'signatoriesRequired', 2, 3),
        exitRules: String(a.exitRules ?? '').trim() || null,
      }
      const err = proposalError('RULE_CHANGE', changes, members)
      if (err) throw new RuleError('VALIDATION', err)
      const version = await addVersion(tx, group, changes)
      return { version }
    })
  },

  async setPaymentInstructions(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const text = String(a.text ?? '').trim().slice(0, 1000)
      tx.update('savings_group', { groupId: group.groupId }, { paymentInstructions: text || null })
      return { ok: true }
    })
  },

  async setGuide(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const text = String(a.text ?? '').trim().slice(0, 20_000)
      tx.update('savings_group', { groupId: group.groupId }, { guide: text || null })
      return { ok: true }
    })
  },

  /** Bring back someone who left: still leaving → stays; left → rejoins at the next round. */
  async readmitMember(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const member = members.find((m) => m.userId === a.userId)
      if (!member) throw new RuleError('NOT_FOUND')
      let status = readmitStatus(member.status)
      if (!status) return { status: member.status } // already in (or a retry)
      if (status === 'WAITING') {
        if (!groupHasRoom(members)) throw new RuleError('GROUP_FULL')
        const [entries, cycles] = await Promise.all([loadEntries(group.groupId), loadCycles(group.groupId)])
        // Settle the old round first, or the refund would be lost once they count as a member again.
        if (refundDue(entries, member.userId, cyclesWithoutPayoutTo(cycles, member.userId)) > 0) throw new RuleError('REFUND_FIRST')
        if (!group.currentCycle) status = 'ACTIVE' // between rounds: they're in the next round's order when it starts
      }
      tx.update('membership', { groupId: group.groupId, userId: member.userId }, { status })
      return { status }
    })
  },

  async updateMember(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      if (!members.some((m) => m.userId === a.userId)) throw new RuleError('NOT_FOUND')
      const displayName = String(a.displayName ?? '').trim().slice(0, 60)
      if (!displayName) throw new RuleError('VALIDATION', 'displayName')
      const phone = String(a.phone ?? '').replace(/[^\d+ ]/g, '').trim().slice(0, 20) || null
      tx.update('membership', { groupId: group.groupId, userId: String(a.userId) }, { displayName, phone })
      return { ok: true }
    })
  },

  /** Two members who haven't collected this round agree to swap turns; the treasurer records it. */
  async swapTurns(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      if (!group.currentCycle) throw new RuleError('LOCKED', 'no round is running')
      const x = String(a.a), y = String(a.b)
      const cycles = await loadCycles(group.groupId)
      const received = receivedThisRotation(cycles, group.rotation)
      const ok = (u: string) => members.some((m) => m.userId === u && m.status === 'ACTIVE') && !received.has(u)
      if (x === y || !ok(x) || !ok(y)) throw new RuleError('VALIDATION', 'both must be active members who have not collected this round')
      const { createdAt: _c, ...latest } = await latestConstitution(group.groupId)
      const order = swapOrder((latest.payoutOrder ?? []).filter(Boolean) as string[], x, y)
      const pending = latest.version !== group.constitutionVersion // a rule change waits for the next cycle: keep its start
      const version = latest.version + 1
      tx.insert('constitution_version', { ...latest, version, payoutOrder: order, effectiveFromCycle: pending ? latest.effectiveFromCycle : group.currentCycle })
      if (!pending) tx.update('savings_group', { groupId: group.groupId }, { constitutionVersion: version })
      for (const [i, userId] of order.entries()) tx.update('membership', { groupId: group.groupId, userId }, { payoutPosition: i + 1 })
      const open = cycles.find((c) => c.number === group.currentCycle && c.status === 'OPEN')
      if (open && (open.recipientUserId === x || open.recipientUserId === y)) {
        tx.update('cycle', { groupId: group.groupId, number: open.number }, { recipientUserId: open.recipientUserId === x ? y : x })
      }
      return { order }
    })
  },

  /** After a round ends the group waits; the treasurer starts the next one, keeping the order or redrawing it. */
  async startNextRound(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      if (group.currentCycle || !group.rotationsCompleted) throw new RuleError('LOCKED')
      const { createdAt: _c, ...latest } = await latestConstitution(group.groupId)
      const active = members.filter((m) => m.status === 'ACTIVE').map((m) => m.userId)
      if (active.length < MIN_MEMBERS) throw new RuleError('VALIDATION', `at least ${MIN_MEMBERS} members`)
      const kept = ((latest.payoutOrder ?? []).filter(Boolean) as string[]).filter((u) => active.includes(u))
      const seed = a.redraw ? crypto.randomUUID() : latest.lotterySeed
      const order = a.redraw ? drawOrder(active, seed!) : kept.concat(active.filter((u) => !kept.includes(u)))
      const cycles = await loadCycles(group.groupId)
      const number = Math.max(0, ...cycles.map((c) => c.number)) + 1
      const version = latest.version + 1
      tx.insert('constitution_version', { ...latest, version, payoutOrder: order, lotterySeed: seed, effectiveFromCycle: number })
      for (const [i, userId] of order.entries()) {
        // Members added between rounds start paying from this cycle; existing members keep their joined cycle.
        const member = members.find((m) => m.userId === userId)
        tx.update('membership', { groupId: group.groupId, userId }, { payoutPosition: i + 1, ...(member?.joinedCycle == null ? { joinedCycle: number } : {}) })
      }
      const startsAt = now()
      const { deadline } = cycleDates(startsAt, latest.frequency, latest.deadlineDayOffset)
      tx.insert('cycle', { groupId: group.groupId, number, rotation: group.rotation, startsAt: startsAt.toISOString(), deadline, recipientUserId: order[0], status: 'OPEN' })
      tx.update('savings_group', { groupId: group.groupId }, { currentCycle: number, constitutionVersion: version })
      return { order, number }
    })
  },

  // ----- savings and loans -----

  /** Record a member's savings deposit or withdrawal (treasurer only, offline-safe). */
  async recordSavings(a, caller) {
    const id = checkId(a.id)
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const entries = await loadEntries(group.groupId)
      const already = entries.find((e) => e.id === id)
      if (already) return { entry: already }
      const type = a.type === 'SAVINGS_WITHDRAWAL' ? 'SAVINGS_WITHDRAWAL' : 'SAVINGS_DEPOSIT'
      const userId = String(a.userId ?? '')
      const member = members.find((m) => m.userId === userId)
      if (!member) throw new RuleError('NOT_FOUND', 'member')
      if (type === 'SAVINGS_DEPOSIT' && member.status === 'EXITED') throw new RuleError('VALIDATION', 'member has left')
      const amount = int(a.amount, 'amount', 1)
      const recordedAt = String(a.recordedAt)
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const { method, txn } = paymentFields(a)
      const receiptKey = await checkReceiptKey(group.groupId, id, a.receiptKey)
      if (type === 'SAVINGS_WITHDRAWAL') {
        const [loans, seconders] = await Promise.all([
          all<Loan>('SELECT * FROM savings_loan WHERE group_id = ?', group.groupId),
          all<LoanSeconder>('SELECT * FROM loan_seconder WHERE group_id = ?', group.groupId),
        ])
        const free = freeSavings(entries, loans, seconders, userId)
        if (amount > free) throw new RuleError('OVERPAYMENT', `only ${group.currency} ${free} can be withdrawn`)
      }
      if (txn) await claimTxn(tx, group.groupId, method, txn, id)
      const entry = tx.insert('ledger_entry', {
        id, groupId: group.groupId, type, amount, userId, paymentMethod: method, transactionId: txn, receiptKey,
        recordedBy: caller.sub, recordedAt, syncedAt: now().toISOString(),
      })
      return { entry }
    })
  },

  /** Move a member's own free savings to their contribution for the open cycle (owner only; treasurer for no-app). */
  async useSavingsForContribution(a, caller) {
    const id = a.id ? checkId(a.id) : crypto.randomUUID()
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, constitution, members } = await loadGroup(a.groupId)
      const userId = a.userId ? String(a.userId) : caller.sub
      const member = members.find((m) => m.userId === userId)
      if (!member) throw new RuleError('NOT_FOUND')
      if (userId !== caller.sub) {
        requireRole(members, caller.sub, ['TREASURER'])
        if (member.email) throw new RuleError('FORBIDDEN') // only the owner, or a treasurer for a member without the app
      }
      const entries = await loadEntries(group.groupId)
      const already = entries.filter((e) => e.id === id || e.paymentId === id)
      if (already.length) return { parts: already }
      if (!group.currentCycle) throw new RuleError('LOCKED', 'no round is running')
      const cycle = await one<Cycle>('SELECT * FROM cycle WHERE group_id = ? AND number = ?', group.groupId, group.currentCycle)
      if (!cycle) throw new RuleError('NOT_FOUND', 'cycle')
      const recordedAt = String(a.recordedAt ?? now().toISOString())
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const due = member.status === 'ACTIVE' || member.status === 'EXITING'
      if (!due) throw new RuleError('LOCKED', 'no contribution due')
      const cyclesDue = cycle.number - (member.joinedCycle ?? 1) + 1
      const owed = owes(entries, member.userId, cycle.number, constitution, cyclesDue, due)
      if (owed.contribution <= 0) throw new RuleError('VALIDATION', 'nothing owed for contribution')
      const amount = a.amount != null ? int(a.amount, 'amount', 1) : owed.contribution
      if (amount > owed.contribution) throw new RuleError('OVERPAYMENT', `contribution due is ${group.currency} ${owed.contribution}`)
      const [loans, seconders] = await Promise.all([
        all<Loan>('SELECT * FROM savings_loan WHERE group_id = ?', group.groupId),
        all<LoanSeconder>('SELECT * FROM loan_seconder WHERE group_id = ?', group.groupId),
      ])
      const free = freeSavings(entries, loans, seconders, member.userId)
      if (amount > free) throw new RuleError('OVERPAYMENT', `free savings is ${group.currency} ${free}`)
      const syncedAt = now().toISOString()
      const created: LedgerRow[] = []
      created.push(tx.insert('ledger_entry', {
        id, groupId: group.groupId, type: 'SAVINGS_TO_CONTRIBUTION', amount, userId: member.userId, cycleNumber: cycle.number,
        reason: 'savings to contribution', recordedBy: caller.sub, recordedAt, syncedAt,
      }) as LedgerRow)
      const parts = allocatePayment(
        amount, { ...owed, levy: 0, fines: 0, cover: 0 }, constitution.investedPercent,
        ownPaidThisCycle(entries, member.userId, cycle.number), investedThisCycle(entries, member.userId, cycle.number),
      )
      for (const [i, p] of parts.entries()) {
        created.push(tx.insert('ledger_entry', {
          id: `${id}#${i + 1}`, groupId: group.groupId, type: p.type, amount: p.amount, source: p.source ?? null,
          userId: member.userId, cycleNumber: cycle.number, paymentId: id, recordedBy: caller.sub, recordedAt, syncedAt,
        }) as LedgerRow)
      }
      return { parts: created }
    })
  },

  /** A member (or a treasurer for a member without the app) asks for a loan, naming seconders and their pledges. */
  async requestLoan(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      const borrowerId = a.borrowerId ? String(a.borrowerId) : caller.sub
      if (borrowerId !== caller.sub) requireRole(members, caller.sub, ['TREASURER'])
      const borrower = members.find((m) => m.userId === borrowerId)
      if (!borrower || borrower.status !== 'ACTIVE') throw new RuleError('VALIDATION', 'borrower must be an active member')
      const amount = int(a.amount, 'amount', 1)
      const termMonths = int(a.termMonths, 'termMonths', 1, MAX_LOAN_MONTHS)
      const rateBp = int(a.interestRateBp, 'interestRateBp', 0, MAX_INTEREST_BP)
      const interestOnly = !!a.interestOnly
      const reason = String(a.reason ?? '').trim().slice(0, 200) || null
      const raw = Array.isArray(a.seconders) ? (a.seconders as { userId?: unknown; amount?: unknown }[]) : []
      if (!raw.length) throw new RuleError('VALIDATION', 'at least one seconder')
      const seconders = raw.map((s) => ({ userId: String(s.userId ?? ''), amount: int(Number(s.amount), 'seconder amount', 1) }))
      if (new Set(seconders.map((s) => s.userId)).size !== seconders.length) throw new RuleError('VALIDATION', 'seconders must be different')
      if (seconders.some((s) => s.userId === borrowerId)) throw new RuleError('VALIDATION', 'the borrower cannot second their own loan')
      const [entries, loans, allSeconders] = await Promise.all([
        loadEntries(group.groupId),
        all<Loan>('SELECT * FROM savings_loan WHERE group_id = ?', group.groupId),
        all<LoanSeconder>('SELECT * FROM loan_seconder WHERE group_id = ?', group.groupId),
      ])
      const float = loanFloat(amount)
      const borrowerFree = savingsBalance(entries, borrowerId) - pledgedSavings(loans, allSeconders, borrowerId)
      if (borrowerFree < float) throw new RuleError('VALIDATION', `borrower needs ${group.currency} ${float} free savings as float`)
      for (const s of seconders) {
        const m = members.find((x) => x.userId === s.userId)
        if (!m || m.status !== 'ACTIVE') throw new RuleError('VALIDATION', 'seconders must be active members')
        const free = savingsBalance(entries, s.userId) - pledgedSavings(loans, allSeconders, s.userId)
        if (free < s.amount) throw new RuleError('VALIDATION', `${m.displayName} has only ${group.currency} ${Math.max(0, free)} free savings`)
      }
      const pledged = seconders.reduce((sum, s) => sum + s.amount, 0)
      if (pledged < loanSecondersNeeded(amount)) throw new RuleError('VALIDATION', `seconders must cover ${group.currency} ${loanSecondersNeeded(amount)}`)
      const loanId = crypto.randomUUID()
      const loan = tx.insert('savings_loan', {
        id: loanId, groupId: group.groupId, borrowerUserId: borrowerId, principal: amount, termMonths,
        interestRateBp: rateBp, interestOnly, status: 'PENDING', borrowerFloat: float, requestedBy: caller.sub, reason,
      })
      for (const s of seconders) tx.insert('loan_seconder', { loanId, groupId: group.groupId, userId: s.userId, amount: s.amount, status: 'PENDING' })
      return { loan, interest: loanInterestTotal(amount, rateBp, termMonths) }
    })
  },

  /** A seconder approves or declines; a treasurer may record it for a seconder without the app. */
  async answerLoanSeconder(a, caller) {
    const found = await one<Loan>('SELECT * FROM savings_loan WHERE id = ?', checkId(a.loanId))
    if (!found) throw new RuleError('NOT_FOUND')
    return writeGroup(found.groupId, async (tx) => {
      const { members } = await loadGroup(found.groupId)
      const loan = (await one<Loan>('SELECT * FROM savings_loan WHERE id = ?', found.id))!
      const seconderId = a.userId ? String(a.userId) : caller.sub
      if (seconderId !== caller.sub) {
        requireRole(members, caller.sub, ['TREASURER'])
        const m = members.find((x) => x.userId === seconderId)
        if (!m || m.email) throw new RuleError('FORBIDDEN')
      }
      const seconders = await all<LoanSeconder>('SELECT * FROM loan_seconder WHERE loan_id = ?', loan.id)
      const mine = seconders.find((s) => s.userId === seconderId)
      if (!mine) throw new RuleError('NOT_FOUND')
      if (mine.status !== 'PENDING') return { status: mine.status, loanStatus: loan.status }
      if (loan.status !== 'PENDING') throw new RuleError('CLOSED')
      const approve = !!a.approve
      tx.update('loan_seconder', { loanId: loan.id, userId: seconderId }, { status: approve ? 'APPROVED' : 'DECLINED', recordedBy: seconderId === caller.sub ? null : caller.sub })
      const after = seconders.map((s) => (s.userId === seconderId ? { ...s, status: approve ? 'APPROVED' : 'DECLINED' } : s))
      const loanStatus = after.some((s) => s.status === 'DECLINED') ? 'REJECTED' : after.every((s) => s.status === 'APPROVED') ? 'APPROVED' : 'PENDING'
      if (loanStatus !== loan.status) tx.update('savings_loan', { id: loan.id }, { status: loanStatus })
      return { status: approve ? 'APPROVED' : 'DECLINED', loanStatus }
    })
  },

  /** Treasurer gives the approved loan from the savings pool (offline-safe). */
  async disburseLoan(a, caller) {
    const id = checkId(a.id)
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const entries = await loadEntries(group.groupId)
      const already = entries.find((e) => e.id === id)
      if (already) return { entry: already }
      const loan = await one<Loan>('SELECT * FROM savings_loan WHERE id = ?', checkId(a.loanId))
      if (!loan || loan.groupId !== group.groupId) throw new RuleError('NOT_FOUND')
      if (loan.status !== 'APPROVED') throw new RuleError('NOT_APPROVED')
      const borrower = members.find((m) => m.userId === loan.borrowerUserId)
      if (!borrower || borrower.status !== 'ACTIVE') throw new RuleError('LOCKED', 'the borrower is no longer active')
      const pool = savingsPool(entries)
      if (loan.principal > pool) throw new RuleError('VALIDATION', `the savings pool holds ${group.currency} ${pool}`)
      const recordedAt = String(a.recordedAt)
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const { method, txn } = paymentFields(a)
      const receiptKey = await checkReceiptKey(group.groupId, id, a.receiptKey)
      if (txn) await claimTxn(tx, group.groupId, method, txn, id)
      const startsAt = now()
      const due = addMonths(startsAt, loan.termMonths)
      const entry = tx.insert('ledger_entry', {
        id, groupId: group.groupId, type: 'LOAN_DISBURSED', amount: loan.principal, userId: loan.borrowerUserId, refId: loan.id,
        paymentMethod: method, transactionId: txn, receiptKey, recordedBy: caller.sub, recordedAt, syncedAt: now().toISOString(),
      })
      tx.update('savings_loan', { id: loan.id }, { status: 'ACTIVE', startsAt: startsAt.toISOString(), dueAt: due.toISOString() })
      return { entry }
    })
  },

  /** Borrower repays interest first, then principal; interest is shared among depositors by their balances. */
  async recordLoanPayment(a, caller) {
    const id = checkId(a.id)
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const entries = await loadEntries(group.groupId)
      const existing = entries.filter((e) => e.paymentId === id)
      if (existing.length) return { parts: existing }
      const loan = await one<Loan>('SELECT * FROM savings_loan WHERE id = ?', checkId(a.loanId))
      if (!loan || loan.groupId !== group.groupId) throw new RuleError('NOT_FOUND')
      if (loan.status !== 'ACTIVE') throw new RuleError('CLOSED')
      const recordedAt = String(a.recordedAt)
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const amount = int(a.amount, 'amount', 1)
      const { method, txn } = paymentFields(a)
      const receiptKey = await checkReceiptKey(group.groupId, id, a.receiptKey)
      const totals = loanTotals(loan, entries)
      if (a.interestOnly && amount > totals.outstandingInterest) {
        throw new RuleError('OVERPAYMENT', `interest outstanding is ${group.currency} ${totals.outstandingInterest}`)
      }
      if (!a.interestOnly && amount > totals.outstanding) throw new RuleError('OVERPAYMENT', `outstanding is ${group.currency} ${totals.outstanding}`)
      if (txn) await claimTxn(tx, group.groupId, method, txn, id)
      const interestPart = Math.min(amount, totals.outstandingInterest)
      const principalPart = amount - interestPart
      const syncedAt = now().toISOString()
      const base = { groupId: group.groupId, paymentMethod: method, transactionId: txn, receiptKey, recordedBy: caller.sub, recordedAt, syncedAt }
      const created: LedgerRow[] = []
      let part = 0
      if (interestPart > 0) {
        created.push(tx.insert('ledger_entry', { ...base, id: `${id}#${++part}`, type: 'LOAN_INTEREST', amount: interestPart, userId: loan.borrowerUserId, refId: loan.id, paymentId: id }) as LedgerRow)
        const shares = allocateInterest(interestPart, members.map((m) => ({ userId: m.userId, balance: savingsBalance(entries, m.userId) })))
        for (const [i, share] of shares.entries()) {
          created.push(tx.insert('ledger_entry', {
            ...base, id: `${id}#i${i + 1}`, type: 'SAVINGS_INTEREST', amount: share.amount, userId: share.userId, refId: loan.id, reason: 'loan interest share',
          }) as LedgerRow)
        }
      }
      if (principalPart > 0) {
        created.push(tx.insert('ledger_entry', { ...base, id: `${id}#${++part}`, type: 'LOAN_PRINCIPAL', amount: principalPart, userId: loan.borrowerUserId, refId: loan.id, paymentId: id }) as LedgerRow)
      }
      const after = loanTotals(loan, [...entries, ...created])
      if (after.outstanding === 0) tx.update('savings_loan', { id: loan.id }, { status: 'CLOSED', closedAt: syncedAt })
      return { parts: created }
    })
  },

  /** Overdue loan: take the unpaid principal from the borrower's float first, then the seconders' savings. */
  async defaultLoan(a, caller) {
    const id = checkId(a.id)
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const loan = await one<Loan>('SELECT * FROM savings_loan WHERE id = ?', checkId(a.loanId))
      if (!loan || loan.groupId !== group.groupId) throw new RuleError('NOT_FOUND')
      if (loan.status === 'DEFAULTED') return { seizures: [] }
      if (loan.status !== 'ACTIVE') throw new RuleError('LOCKED', 'only an active loan can default')
      const entries = await loadEntries(group.groupId)
      const totals = loanTotals(loan, entries)
      if (totals.outstandingPrincipal <= 0) throw new RuleError('LOCKED', 'nothing outstanding')
      if (!loanOverdue(loan, now())) throw new RuleError('LOCKED', 'the loan is not due yet')
      const seconders = await all<LoanSeconder>('SELECT * FROM loan_seconder WHERE loan_id = ?', loan.id)
      const { seizures, unseized } = defaultSeizures(loan, seconders, totals.outstandingPrincipal)
      if (unseized > 0) throw new RuleError('VALIDATION', 'pledged savings do not cover the loan')
      for (const s of seizures) {
        if (savingsBalance(entries, s.userId) < s.amount) throw new RuleError('LOCKED', 'savings changed since the pledge')
      }
      const recordedAt = String(a.recordedAt)
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const syncedAt = now().toISOString()
      seizures.forEach((s, i) => tx.insert('ledger_entry', {
        id: `${id}#${i + 1}`, groupId: group.groupId, type: 'SAVINGS_SEIZED', amount: s.amount, userId: s.userId, refId: loan.id,
        reason: 'loan default', recordedBy: caller.sub, recordedAt, syncedAt,
      }))
      tx.update('savings_loan', { id: loan.id }, { status: 'DEFAULTED', closedAt: syncedAt })
      return { seizures }
    })
  },

  async drawPayoutOrder(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, constitution, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      if (hasStarted(group)) throw new RuleError('LOCKED')
      const active = members.filter((m) => m.status === 'ACTIVE')
      if (active.length < MIN_MEMBERS) throw new RuleError('VALIDATION', `at least ${MIN_MEMBERS} members`)
      const seed = crypto.randomUUID()
      const order = drawOrder(active.map((m) => m.userId), seed)
      const startsAt = now()
      const { deadline } = cycleDates(startsAt, constitution.frequency, constitution.deadlineDayOffset)

      // Rules are versioned data (constitution III): the drawn order becomes a new version, effective cycle 1.
      const version = constitution.version + 1
      const { createdAt: _c, ...rest } = constitution
      tx.insert('constitution_version', { ...rest, version, payoutOrder: order, lotterySeed: seed, effectiveFromCycle: 1 })
      for (const [i, userId] of order.entries()) {
        tx.update('membership', { groupId: group.groupId, userId }, { payoutPosition: i + 1, joinedCycle: 1 })
      }
      tx.insert('cycle', { groupId: group.groupId, number: 1, rotation: 1, startsAt: startsAt.toISOString(), deadline, recipientUserId: order[0], status: 'OPEN' })
      tx.update('savings_group', { groupId: group.groupId }, { currentCycle: 1, constitutionVersion: version })
      return { order, seed }
    })
  },

  // ----- money (US1–US3); these come through the offline outbox and are idempotent on `id` -----

  async recordPayment(a, caller) {
    const id = checkId(a.id)
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, constitution, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const entries = await loadEntries(group.groupId)
      const existing = entries.filter((e) => e.paymentId === id)
      if (existing.length) return { parts: existing } // retry of an already-recorded payment

      if (!group.currentCycle) throw new RuleError('LOCKED')
      const cycle = await one<Cycle>('SELECT * FROM cycle WHERE group_id = ? AND number = ?', group.groupId, group.currentCycle)
      if (!cycle) throw new RuleError('NOT_FOUND', 'cycle')
      const member = members.find((m) => m.userId === a.userId)
      if (!member) throw new RuleError('NOT_FOUND', 'member')
      const amount = int(a.amount, 'amount', 1)
      const offset = a.paymentMethod === OFFSET
      if (offset && member.userId !== cycle.recipientUserId) throw new RuleError('VALIDATION', 'only this cycle\'s recipient can pay from their payout')
      const { method, txn } = offset ? { method: OFFSET, txn: null } : paymentFields(a)
      const recordedAt = String(a.recordedAt)
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const receiptKey = await checkReceiptKey(group.groupId, id, a.receiptKey)

      if (method === 'CASH' && !a.confirmDuplicate &&
          possibleCashDuplicate(entries, { userId: member.userId, cycle: cycle.number, amount, recordedBy: caller.sub, recordedAt })) {
        throw new RuleError('POSSIBLE_DUPLICATE')
      }

      const due = member.status === 'ACTIVE' || member.status === 'EXITING'
      // ponytail: levy arrears stop when a member exits or is WAITING; settle those off-app.
      const cyclesDue = due ? cycle.number - (member.joinedCycle ?? 1) + 1 : 0
      const owed = owes(entries, member.userId, cycle.number, constitution, cyclesDue, due)
      const parts = allocatePayment(
        amount, owed, constitution.investedPercent,
        ownPaidThisCycle(entries, member.userId, cycle.number),
        investedThisCycle(entries, member.userId, cycle.number),
      )

      if (txn) await claimTxn(tx, group.groupId, method, txn, id)
      const syncedAt = now().toISOString()
      const created: LedgerRow[] = parts.map((p, i) => tx.insert('ledger_entry', {
        id: `${id}#${i + 1}`, groupId: group.groupId, type: p.type, amount: p.amount, source: p.source ?? null,
        userId: member.userId, cycleNumber: cycle.number, paymentId: id, paymentMethod: method,
        transactionId: txn, receiptKey, recordedBy: caller.sub, recordedAt, syncedAt,
      }) as LedgerRow)

      // Paid on the phone before the deadline but synced after the automatic fine (research R13).
      const fine = fineToReverse([...entries, ...created], group.groupId, member.userId, cycle.number, cycle.deadline, recordedAt, constitution.contributionAmount)
      if (fine) {
        tx.insert('ledger_entry', {
          id: `rev#${fine}`, groupId: group.groupId, type: 'REVERSAL', amount: constitution.lateFine, reversesId: fine,
          userId: member.userId, cycleNumber: cycle.number, reason: 'paid before deadline, synced late',
          recordedBy: 'system', recordedAt: syncedAt, syncedAt,
        }, { orIgnore: true })
      }
      if (!offset) tx.update('membership', { groupId: group.groupId, userId: member.userId }, { lastPaymentMethod: method })
      return { parts: created, fineReversed: fine }
    })
  },

  async recordEntry(a, caller) {
    const id = checkId(a.id)
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, constitution, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const entries = await loadEntries(group.groupId)
      const already = entries.find((e) => e.id === id)
      if (already) return { entry: already }
      if (!hasStarted(group)) throw new RuleError('LOCKED')
      const recordedAt = String(a.recordedAt)
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const amount = int(a.amount, 'amount', a.type === 'UT_VALUATION' ? 0 : 1)
      const { method, txn } = MOVES_MONEY.includes(a.type) ? paymentFields(a) : { method: null, txn: null }
      const receiptKey = await checkReceiptKey(group.groupId, id, a.receiptKey)
      const cycles = await loadCycles(group.groupId)
      // Between rounds no cycle is open: refunds, welfare payouts and the unit trust still work.
      const cycle = cycles.find((x) => x.number === group.currentCycle)!
      if (!cycle && (a.type === 'PAYOUT' || a.type === 'WELFARE_COVER')) throw new RuleError('LOCKED', 'the next round has not started')
      const base = {
        id, groupId: group.groupId, amount, paymentMethod: method, transactionId: txn, receiptKey,
        recordedBy: caller.sub, recordedAt, syncedAt: now().toISOString(),
      }

      if (a.type === 'PAYOUT') {
        // Not everyone has paid: only with a passed short-payout vote for this cycle.
        let shortVote: string | null = null
        if (!payoutAllowed(members, entries, cycle.number, constitution.contributionAmount)) {
          const proposal = a.refId ? await one<Proposal>('SELECT * FROM proposal WHERE id = ?', String(a.refId)) : null
          if (!proposal || proposal.groupId !== group.groupId || proposal.kind !== 'SHORT_PAYOUT' || proposal.status !== 'PASSED' ||
              Number(parsePayload(proposal.payload).cycle) !== cycle.number || proposalUsed(entries, proposal.id)) throw new RuleError('PAYOUT_BLOCKED')
          shortVote = proposal.id
        }
        const potNow = pot(entries, cycle.number)
        if (potNow < 1) throw new RuleError('VALIDATION', 'nothing collected yet')
        if (amount !== potNow) throw new RuleError('VALIDATION', `payout must equal the pot (${group.currency} ${potNow})`)
        if (txn) await claimTxn(tx, group.groupId, method!, txn, id)
        // FR-012: a recipient who opted in has the pot invested for them instead of paid out.
        const recipient = members.find((m) => m.userId === cycle.recipientUserId)
        const invest = !!recipient?.investPayout && !utLockReason(group.rotationsCompleted, members, constitution.signatoriesRequired)
        const entry = tx.insert('ledger_entry', invest
          ? { ...base, type: 'UT_DEPOSIT', source: 'PAYOUT', userId: cycle.recipientUserId, cycleNumber: cycle.number }
          : { ...base, type: 'PAYOUT', userId: cycle.recipientUserId, cycleNumber: cycle.number, refId: shortVote })
        if (invest && !group.lastReviewAt) tx.update('savings_group', { groupId: group.groupId }, { lastReviewAt: base.syncedAt })
        tx.update('cycle', { groupId: group.groupId, number: cycle.number }, { status: 'COMPLETE' })
        const next = await openNextCycle(tx, group, constitution, members, cycles, cycle)
        return { entry, nextCycle: next }
      }

      if (a.type === 'REFUND') {
        const member = members.find((m) => m.userId === a.userId)
        if (!member || member.status !== 'EXITED') throw new RuleError('VALIDATION', 'refunds are for exited members')
        const due = refundDue(entries, member.userId, cyclesWithoutPayoutTo(cycles, member.userId))
        if (amount > due) throw new RuleError('OVERPAYMENT', `refund due is ${group.currency} ${due}`)
        if (txn) await claimTxn(tx, group.groupId, method!, txn, id)
        return { entry: tx.insert('ledger_entry', { ...base, type: 'REFUND', userId: member.userId }) }
      }

      // Welfare money moves only with a passed, unused proposal (FR-008).
      if (a.type === 'WELFARE_OUT' || a.type === 'WELFARE_COVER') {
        const proposal = a.refId ? await one<Proposal>('SELECT * FROM proposal WHERE id = ?', String(a.refId)) : null
        if (!proposal || proposal.groupId !== group.groupId || proposal.kind !== a.type || proposal.status !== 'PASSED') throw new RuleError('NOT_APPROVED')
        if (proposalUsed(entries, proposal.id)) throw new RuleError('LOCKED', 'this vote has already been used')
        const p = parsePayload(proposal.payload)
        if (amount > Number(p.amount)) throw new RuleError('OVERPAYMENT', `the vote approved ${group.currency} ${p.amount}`)
        if (amount > welfare(entries)) throw new RuleError('VALIDATION', `the welfare fund holds ${group.currency} ${welfare(entries)}`)
        if (a.type === 'WELFARE_COVER') {
          const short = shortfall(entries, String(p.userId), cycle.number, constitution.contributionAmount)
          if (amount > short) throw new RuleError('OVERPAYMENT', `shortfall is ${group.currency} ${short}`)
        }
        if (txn) await claimTxn(tx, group.groupId, method!, txn, id)
        return {
          entry: tx.insert('ledger_entry', {
            ...base, type: a.type, refId: proposal.id, userId: (p.userId as string) ?? null,
            cycleNumber: a.type === 'WELFARE_COVER' ? cycle.number : null, reason: (p.reason as string) ?? null,
          }),
        }
      }

      // Unit trust (FR-009): only after a clean rotation with a treasurer and enough signatories.
      if (a.type === 'UT_DEPOSIT' || a.type === 'UT_VALUATION' || a.type === 'UT_WITHDRAWAL') {
        const lock = utLockReason(group.rotationsCompleted, members, constitution.signatoriesRequired)
        if (lock) throw new RuleError('LOCKED', lock)
        let entry: Record<string, unknown> = { ...base, type: a.type }
        if (a.type === 'UT_DEPOSIT') {
          // Contribution and payout deposits come from recordPayment / PAYOUT; here only the welfare fund.
          if (amount > welfare(entries)) throw new RuleError('VALIDATION', `the welfare fund holds ${group.currency} ${welfare(entries)}`)
          entry = { ...entry, source: 'WELFARE' }
        }
        if (a.type === 'UT_WITHDRAWAL') {
          const request = a.refId ? await one<WithdrawalRequest>('SELECT * FROM withdrawal_request WHERE id = ?', String(a.refId)) : null
          if (!request || request.groupId !== group.groupId || request.status !== 'APPROVED') throw new RuleError('NOT_APPROVED')
          if (amount !== request.amount) throw new RuleError('VALIDATION', `the request was for ${group.currency} ${request.amount}`)
          entry = { ...entry, refId: request.id, reason: request.reason }
          tx.update('withdrawal_request', { id: request.id }, { status: 'EXECUTED' })
        }
        if (txn) await claimTxn(tx, group.groupId, method!, txn, id)
        tx.insert('ledger_entry', entry)
        // A statement value is the quarterly review (FR-011); the first deposit starts the clock.
        if (a.type === 'UT_VALUATION') tx.update('savings_group', { groupId: group.groupId }, { lastReviewAt: base.syncedAt, reviewDue: false })
        else if (!group.lastReviewAt) tx.update('savings_group', { groupId: group.groupId }, { lastReviewAt: base.syncedAt })
        return { entry }
      }

      throw new RuleError('VALIDATION', `type ${a.type}`)
    })
  },

  async reverseEntry(a, caller) {
    const id = checkId(a.id)
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const entries = await loadEntries(group.groupId)
      const already = entries.find((e) => e.id === id)
      if (already) return { entry: already }
      const reason = String(a.reason ?? '').trim()
      if (!reason) throw new RuleError('VALIDATION', 'reason')
      const recordedAt = String(a.recordedAt)
      checkRecordedAt(recordedAt, now(), group.startedAt)
      const targets = entries.filter((e) => e.id === a.targetId || e.paymentId === a.targetId)
      if (!targets.length) throw new RuleError('NOT_FOUND')
      if (targets.some((t) => ['REVERSAL', 'PAYOUT', 'LOAN_DISBURSED', 'LOAN_PRINCIPAL', 'LOAN_INTEREST', 'SAVINGS_SEIZED', 'SAVINGS_INTEREST', 'SAVINGS_TO_CONTRIBUTION'].includes(t.type))) {
        throw new RuleError('LOCKED', 'this entry cannot be reversed')
      }
      if (isReversed(entries, a.targetId) || targets.some((t) => isReversed(entries, t.id) || (t.paymentId && isReversed(entries, t.paymentId)))) {
        throw new RuleError('ALREADY_REVERSED')
      }
      // A reversed savings deposit must not push a member's balance below their pledges or empty the pool.
      const savings = targets.filter((t) => t.type === 'SAVINGS_DEPOSIT' || t.type === 'SAVINGS_WITHDRAWAL')
      if (savings.length) {
        const [loans, seconders] = await Promise.all([
          all<Loan>('SELECT * FROM savings_loan WHERE group_id = ?', group.groupId),
          all<LoanSeconder>('SELECT * FROM loan_seconder WHERE group_id = ?', group.groupId),
        ])
        for (const t of savings) {
          const userId = t.userId ?? ''
          const delta = t.type === 'SAVINGS_DEPOSIT' ? -t.amount : t.amount
          if (savingsBalance(entries, userId) + delta < pledgedSavings(loans, seconders, userId)) throw new RuleError('LOCKED', 'that savings is pledged or already used')
          if (savingsPool(entries) + delta < 0) throw new RuleError('LOCKED', 'the savings pool has been lent out')
        }
      }
      const entry = tx.insert('ledger_entry', {
        id, groupId: group.groupId, type: 'REVERSAL', amount: targets.reduce((s, t) => s + t.amount, 0),
        reversesId: a.targetId, userId: targets[0].userId, cycleNumber: targets[0].cycleNumber, reason,
        recordedBy: caller.sub, recordedAt, syncedAt: now().toISOString(),
      })
      // Free the transaction id so the corrected payment can be recorded (research R4).
      const t = targets.find((x) => x.transactionId && x.paymentMethod)
      if (t) tx.delete('txn_ref', { groupId: group.groupId, paymentMethod: t.paymentMethod, transactionId: t.transactionId })
      return { entry }
    })
  },

  async exitMember(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, constitution, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const member = members.find((m) => m.userId === a.userId)
      if (!member) throw new RuleError('NOT_FOUND')
      if (member.status === 'EXITING' || member.status === 'EXITED') return { status: member.status } // retry
      // A member with a live loan, or seconding one, cannot leave until it is settled.
      const [loans, seconders] = await Promise.all([
        all<Loan>('SELECT * FROM savings_loan WHERE group_id = ?', group.groupId),
        all<LoanSeconder>('SELECT * FROM loan_seconder WHERE group_id = ?', group.groupId),
      ])
      if (loans.some((l) => l.borrowerUserId === member.userId && loanOpenStatus(l.status))) {
        throw new RuleError('LOCKED', 'settle their savings loan first')
      }
      const openLoanIds = new Set(loans.filter((l) => loanOpenStatus(l.status)).map((l) => l.id))
      if (seconders.some((s) => s.userId === member.userId && (s.status === 'PENDING' || s.status === 'APPROVED') && openLoanIds.has(s.loanId))) {
        throw new RuleError('LOCKED', 'they are seconding a loan')
      }
      const cycles = await loadCycles(group.groupId)
      const received = receivedThisRotation(cycles, group.rotation)
      const status = member.status === 'WAITING' ? 'EXITED' : exitStatus(received.has(member.userId))

      // Leaving before their payout while they are this cycle's recipient: hand the cycle to the next person.
      const open = cycles.find((x) => x.number === group.currentCycle && x.status === 'OPEN')
      if (status === 'EXITED' && open?.recipientUserId === member.userId) {
        const after = members.map((m) => (m.userId === member.userId ? { ...m, status } : m))
        const next = nextRecipient(constitution.payoutOrder?.filter(Boolean) ?? [], after, received)
        if (!next) throw new RuleError('LOCKED', 'last recipient of the rotation cannot exit before the payout')
        tx.update('cycle', { groupId: group.groupId, number: open.number }, { recipientUserId: next })
      }
      tx.update('membership', { groupId: group.groupId, userId: member.userId }, { status, payoutPosition: status === 'EXITED' ? null : member.payoutPosition })
      return { status }
    })
  },

  // ----- votes (US2) -----

  async propose(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      const eligible = eligibleAt(members)
      if (!eligible.includes(caller.sub)) throw new RuleError('NOT_ELIGIBLE')
      const kind = String(a.kind)
      if (!PROPOSAL_KINDS.includes(kind as never)) throw new RuleError('VALIDATION', 'kind')
      const payload = parsePayload(a.payload)
      if (kind === 'INVESTED_PERCENT' && !isYearOld(group.startedAt, now())) throw new RuleError('LOCKED', 'the group is not 12 months old yet')
      if (kind === 'RULE_CHANGE') for (const k of Object.keys(payload)) if (!(RULE_FIELDS as readonly string[]).includes(k)) delete payload[k]
      if (kind === 'ROLE_CHANGE' && payload.role !== 'MEMBER' && !members.find((m) => m.userId === payload.userId)?.email) {
        throw new RuleError('VALIDATION', 'a member without the app can only be a member')
      }
      const err = proposalError(kind, payload, members)
      if (err) throw new RuleError(err === 'TREASURER_LIMIT' ? err : 'VALIDATION', err === 'TREASURER_LIMIT' ? undefined : err)
      const proposal = tx.insert('proposal', {
        id: crypto.randomUUID(), groupId: group.groupId, kind, payload, status: 'OPEN', createdBy: caller.sub,
        closesAt: new Date(Date.now() + VOTE_DAYS * 86_400_000).toISOString(),
        eligibleUserIds: eligible, eligibleCount: eligible.length, yesCount: 0, noCount: 0,
      })
      return { proposal }
    })
  },

  async vote(a, caller) {
    const found = await one<Proposal>('SELECT group_id FROM proposal WHERE id = ?', checkId(a.proposalId))
    if (!found) throw new RuleError('NOT_FOUND')
    return writeGroup(found.groupId, async (tx) => {
      const proposal = (await one<Proposal>('SELECT * FROM proposal WHERE id = ?', a.proposalId))!
      const { group, members } = await loadGroup(proposal.groupId)
      if (!members.some((m) => m.userId === caller.sub)) throw new RuleError('FORBIDDEN')
      // A treasurer records the vote of a member without the app (said at a meeting or on WhatsApp).
      const voter = a.forUserId ? String(a.forUserId) : caller.sub
      if (voter !== caller.sub) {
        requireRole(members, caller.sub, ['TREASURER'])
        if (!members.some((m) => m.userId === voter && !m.email)) throw new RuleError('FORBIDDEN')
      }
      if (proposal.status !== 'OPEN' || proposal.closesAt <= now().toISOString()) throw new RuleError('CLOSED')
      if (!proposal.eligibleUserIds.includes(voter)) throw new RuleError('NOT_ELIGIBLE')
      const votes = await all<Vote>('SELECT * FROM vote WHERE proposal_id = ?', proposal.id)
      if (votes.some((v) => v.userId === voter)) throw new RuleError('ALREADY_VOTED')
      tx.insert('vote', { id: `${proposal.id}#${voter}`, groupId: group.groupId, proposalId: proposal.id, userId: voter, yes: !!a.yes, recordedBy: voter === caller.sub ? null : caller.sub })

      // Counted from the vote rows themselves (plus this one); the write guard serialises voters.
      const yesCount = votes.filter((v) => v.yes).length + (a.yes ? 1 : 0)
      const noCount = votes.length + 1 - yesCount
      const status = decide(yesCount, noCount, proposal.eligibleCount)
      const result = status === 'PASSED' ? await applyPassed(tx, group, members, proposal.kind, parsePayload(proposal.payload)) : null
      const changes = { yesCount, noCount, status, result, ...(status === 'OPEN' ? {} : { decidedAt: now().toISOString() }) }
      tx.update('proposal', { id: proposal.id }, changes)
      return { proposal: { ...proposal, ...changes } }
    })
  },

  // ----- unit trust (US3) -----

  async requestWithdrawal(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, constitution, members } = await loadGroup(a.groupId)
      requireRole(members, caller.sub, ['TREASURER'])
      const lock = utLockReason(group.rotationsCompleted, members, constitution.signatoriesRequired)
      if (lock) throw new RuleError('LOCKED', lock)
      const amount = int(a.amount, 'amount', 1)
      const value = utValue(await loadEntries(group.groupId))
      if (value != null && amount > value) throw new RuleError('VALIDATION', `the last statement value is ${group.currency} ${value}`)
      const reason = String(a.reason ?? '').trim()
      if (!reason) throw new RuleError('VALIDATION', 'reason')
      const request = tx.insert('withdrawal_request', { id: crypto.randomUUID(), groupId: group.groupId, amount, reason, status: 'PENDING', requestedBy: caller.sub })
      return { request }
    })
  },

  async approveWithdrawal(a, caller) {
    const found = await one<WithdrawalRequest>('SELECT group_id FROM withdrawal_request WHERE id = ?', checkId(a.requestId))
    if (!found) throw new RuleError('NOT_FOUND')
    return writeGroup(found.groupId, async (tx) => {
      const request = (await one<WithdrawalRequest>('SELECT * FROM withdrawal_request WHERE id = ?', a.requestId))!
      const { constitution, members } = await loadGroup(request.groupId)
      requireRole(members, caller.sub, ['SIGNATORY']) // never the treasurer (FR-010a)
      if (request.status === 'EXECUTED') throw new RuleError('CLOSED')
      const approvals = await all<Approval>('SELECT * FROM approval WHERE request_id = ?', request.id)
      if (approvals.some((x) => x.signatoryUserId === caller.sub)) throw new RuleError('ALREADY_APPROVED')
      const mine = tx.insert('approval', { id: `${request.id}#${caller.sub}`, groupId: request.groupId, requestId: request.id, signatoryUserId: caller.sub } as Approval)
      const signatories = new Set(members.filter((m) => m.role === 'SIGNATORY' && m.status !== 'EXITED').map((m) => m.userId))
      const count = approvalsCount([...approvals, mine].filter((x) => signatories.has(x.signatoryUserId)))
      const status = count >= constitution.signatoriesRequired ? 'APPROVED' : 'PENDING'
      if (status !== request.status) tx.update('withdrawal_request', { id: request.id }, { status })
      return { approvals: count, status }
    })
  },

  // ----- invested share (US4) -----

  async setInvestPayout(a, caller) {
    return writeGroup(checkId(a.groupId), async (tx) => {
      const { group, members } = await loadGroup(a.groupId)
      const me = members.find((m) => m.userId === caller.sub && m.status !== 'EXITED')
      if (!me) throw new RuleError('FORBIDDEN')
      if (a.investPayout && !isYearOld(group.startedAt, now())) throw new RuleError('LOCKED', 'the group is not 12 months old yet')
      tx.update('membership', { groupId: group.groupId, userId: caller.sub }, { investPayout: !!a.investPayout })
      return { investPayout: !!a.investPayout }
    })
  },
} satisfies Record<string, Action>

export type ActionName = keyof typeof actions

// ---------- vote helpers ----------

/**
 * Side effects of a passed vote. Rule and invested-percent changes start next cycle; role changes
 * apply now. Welfare votes only unlock recordEntry (refId). Returns why it could not apply, if so.
 */
async function applyPassed(tx: Tx, group: Group, members: Membership[], kind: string, p: Record<string, unknown>): Promise<string | null> {
  if (kind === 'RULE_CHANGE') await addVersion(tx, group, p)
  if (kind === 'INVESTED_PERCENT') await addVersion(tx, group, { investedPercent: p.investedPercent })
  if (kind === 'ROLE_CHANGE') {
    const err = roleChangeError(members, String(p.userId), p.role as Role) // roles may have moved since the proposal
    if (err) return err
    tx.update('membership', { groupId: group.groupId, userId: String(p.userId) }, { role: String(p.role) })
  }
  return null
}

// ---------- rotation helpers ----------

const receivedThisRotation = (cycles: Cycle[], rotation: number) =>
  new Set(cycles.filter((x) => x.rotation === rotation && x.status === 'COMPLETE').map((x) => x.recipientUserId))

/**
 * After a payout: open the next cycle, or end the rotation (FR-016): EXITING → EXITED,
 * WAITING → ACTIVE and appended to the payout order, rotationsCompleted++.
 */
async function openNextCycle(tx: Tx, group: Group, constitution: Constitution, members: Membership[], cycles: Cycle[], done: Cycle) {
  const received = receivedThisRotation(cycles, group.rotation)
  received.add(done.recipientUserId)
  const number = done.number + 1
  // A rule change passed during the finished cycle takes effect now (FR-004).
  const latest = await latestConstitution(group.groupId)
  if (latest.version > group.constitutionVersion && latest.effectiveFromCycle <= number) {
    constitution = latest
    group = { ...group, constitutionVersion: latest.version }
    tx.update('savings_group', { groupId: group.groupId }, { constitutionVersion: latest.version })
  }
  let order: string[] = (constitution.payoutOrder ?? []).filter(Boolean)
  let rotation = group.rotation
  let roster: Membership[] = members
  let recipient = nextRecipient(order, roster, received)

  if (!recipient) {
    rotation += 1
    roster = members.map((m) => ({ ...m, status: m.status === 'EXITING' ? 'EXITED' : m.status === 'WAITING' ? 'ACTIVE' : m.status }))
    for (const m of roster) {
      const before = members.find((x) => x.userId === m.userId)!
      if (before.status !== m.status) {
        tx.update('membership', { groupId: group.groupId, userId: m.userId }, { status: m.status, ...(m.status === 'ACTIVE' ? { joinedCycle: number } : {}) })
      }
    }
    const newcomers = roster.filter((m) => m.status === 'ACTIVE' && !order.includes(m.userId)).map((m) => m.userId)
    order = order.filter((u) => roster.find((m) => m.userId === u)?.status === 'ACTIVE').concat(newcomers)
    let version = group.constitutionVersion
    if (newcomers.length || order.length !== (constitution.payoutOrder ?? []).length) {
      version += 1
      const { createdAt: _c, ...rest } = constitution
      tx.insert('constitution_version', { ...rest, version, payoutOrder: order, effectiveFromCycle: number })
    }
    // The round is over: wait for the treasurer to start the next one (same order, redraw, or not yet).
    tx.update('savings_group', { groupId: group.groupId }, {
      rotation, rotationsCompleted: group.rotationsCompleted + 1, phase: 'SAFETY_NET', constitutionVersion: version, currentCycle: null,
    })
    return { roundEnded: true }
  }

  const prevDates = cycleDates(new Date(done.startsAt), constitution.frequency, constitution.deadlineDayOffset)
  const startsAt = new Date(Math.max(Date.parse(prevDates.nextStart), Date.now()))
  const { deadline } = cycleDates(startsAt, constitution.frequency, constitution.deadlineDayOffset)
  tx.insert('cycle', { groupId: group.groupId, number, rotation, startsAt: startsAt.toISOString(), deadline, recipientUserId: recipient, status: 'OPEN' })
  tx.update('savings_group', { groupId: group.groupId }, { currentCycle: number })
  return { number, recipient, deadline }
}

