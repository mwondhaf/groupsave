// record-entry: the only writer for user actions (research R2). Every custom mutation in
// amplify/data/resource.ts lands here; business rules live in ./rules.ts.
import { randomBytes, randomUUID } from 'node:crypto'
import { AdminAddUserToGroupCommand, AdminGetUserCommand, CognitoIdentityProviderClient, CreateGroupCommand } from '@aws-sdk/client-cognito-identity-provider'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { createPresignedPost } from '@aws-sdk/s3-presigned-post'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { dataClient, listAll, must, type DataClient } from '../shared/data-client'
import {
  allocatePayment, approvalsCount, checkRecordedAt, cycleDates, cyclesWithoutPayoutTo, decide, drawOrder,
  eligibleAt, exitStatus, fineToReverse, groupHasRoom, investedThisCycle, isReversed, isYearOld, live,
  METHODS, MIN_MEMBERS, nextRecipient, normaliseTxnId, owes, ownPaidThisCycle, payoutAllowed,
  possibleCashDuplicate, pot, PROPOSAL_KINDS, proposalError, proposalUsed, refundDue, roleChangeError,
  RuleError, RULE_FIELDS, shortfall, txnKey, txnRequired, utLockReason, utValue, VOTE_DAYS, welfare,
  type Entry, type Role,
} from './rules'

type Args = Record<string, any>
interface Event {
  arguments: Args
  identity: { sub: string; username: string; claims: Record<string, unknown> }
  /** Amplify Gen 2 passes the field name at the top level, not under `info`. */
  fieldName: string
}
interface Caller {
  sub: string
  username: string
  email: string
}

const ROLES: Role[] = ['MEMBER', 'TREASURER', 'SIGNATORY']
const FREQUENCIES = ['WEEKLY', 'FORTNIGHTLY', 'MONTHLY']
const ID = /^[A-Za-z0-9-]{8,64}$/
const cognito = new CognitoIdentityProviderClient({})
const s3 = new S3Client({})

async function emailOf(username: string): Promise<string> {
  const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: process.env.AMPLIFY_AUTH_USERPOOL_ID, Username: username }))
  return String(user.UserAttributes?.find((a) => a.Name === 'email')?.Value ?? '').toLowerCase()
}

export const handler = async (event: Event) => {
  const caller: Caller = {
    sub: event.identity.sub,
    username: event.identity.username,
    email: String(event.identity.claims.email ?? '').toLowerCase(),
  }
  const fn = actions[event.fieldName]
  if (!fn) throw new Error(`VALIDATION: unknown action ${event.fieldName}`)
  // The web client sends the access token, which has no email claim: look it up when an action needs it.
  if (!caller.email && (event.fieldName === 'createGroup' || event.fieldName === 'acceptInvite')) {
    caller.email = await emailOf(caller.username)
  }
  const c = await dataClient()
  try {
    return await fn(c, event.arguments, caller)
  } catch (err) {
    if (err instanceof RuleError) throw new Error(err.message) // "CODE" or "CODE: detail"
    console.error(err)
    throw err
  }
}

// ---------- loading ----------

async function loadGroup(c: DataClient, groupId: string) {
  const group = await must(c.models.SavingsGroup.get({ groupId }))
  if (!group) throw new RuleError('NOT_FOUND')
  const constitution = await must(c.models.ConstitutionVersion.get({ groupId, version: group.constitutionVersion }))
  if (!constitution) throw new RuleError('NOT_FOUND', 'constitution')
  const members = await listAll((nextToken) => c.models.Membership.list({ groupId, nextToken, limit: 1000 }))
  return { group, constitution, members }
}

// ponytail: loads the whole group ledger per write — fine for pilot groups (hundreds of entries);
// add running balances on SavingsGroup if a group's ledger grows into the tens of thousands.
const loadEntries = async (c: DataClient, groupId: string) =>
  (await listAll((nextToken) => c.models.LedgerEntry.entriesByGroup({ groupId }, { nextToken, limit: 1000 }))) as unknown as (Entry & { transactionId?: string | null })[]

const loadCycles = (c: DataClient, groupId: string) =>
  listAll((nextToken) => c.models.Cycle.list({ groupId, nextToken, limit: 1000 }))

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

const now = () => new Date()

// ---------- transaction-id uniqueness (research R4) ----------

/** Claim a transaction id for this payment; DUPLICATE_TXN if another live payment holds it. */
async function claimTxn(c: DataClient, entries: Entry[], groupId: string, method: string, txnId: string, paymentId: string) {
  const key = txnKey(groupId, method, txnId)
  const existing = await must(c.models.TxnRef.get({ id: key }))
  if (existing) {
    if (existing.paymentId === paymentId) return
    const holderLive = live(entries).some((e) => e.id === existing.paymentId || e.paymentId === existing.paymentId)
    if (holderLive) throw new RuleError('DUPLICATE_TXN')
    await must(c.models.TxnRef.update({ id: key, groupId, paymentId })) // orphan: take over
    return
  }
  const { errors } = await c.models.TxnRef.create({ id: key, groupId, paymentId })
  if (errors?.length) throw new RuleError('DUPLICATE_TXN') // lost a race with another treasurer
}

function paymentFields(a: Args) {
  const method = String(a.paymentMethod ?? '')
  if (!METHODS.includes(method as never)) throw new RuleError('VALIDATION', 'paymentMethod')
  const txn = a.transactionId ? normaliseTxnId(String(a.transactionId)) : null
  if (txnRequired(method) && !txn) throw new RuleError('TXN_REQUIRED')
  return { method, txn }
}

function checkReceiptKey(groupId: string, id: string, key: unknown) {
  if (key == null || key === '') return null
  if (key !== `receipts/${groupId}/${id}.jpg`) throw new RuleError('VALIDATION', 'receiptKey')
  return key as string
}

// ---------- constitution versions (constitution III: rules are versioned data) ----------

async function latestConstitution(c: DataClient, groupId: string) {
  const all = await listAll((nextToken) => c.models.ConstitutionVersion.list({ groupId, nextToken, limit: 1000 }))
  return all.reduce((a, b) => (a.version >= b.version ? a : b))
}

/**
 * A passed rule change: a new version on top of the latest one, effective from the next cycle
 * (FR-004). Before cycle 1 it applies at once. openNextCycle switches to it when that cycle opens.
 */
async function addVersion(c: DataClient, group: { groupId: string; currentCycle?: number | null }, changes: Record<string, unknown>) {
  const latest = await latestConstitution(c, group.groupId)
  const { createdAt: _c, updatedAt: _u, ...rest } = latest as typeof latest & { createdAt?: string; updatedAt?: string }
  const version = latest.version + 1
  const effectiveFromCycle = group.currentCycle ? group.currentCycle + 1 : 1
  await must(c.models.ConstitutionVersion.create({ ...rest, ...changes, version, effectiveFromCycle } as never))
  if (!group.currentCycle) await must(c.models.SavingsGroup.update({ groupId: group.groupId, constitutionVersion: version }))
  return version
}

/** Methods only for money that actually leaves or enters someone's hands. */
const MOVES_MONEY = ['PAYOUT', 'REFUND', 'WELFARE_OUT', 'UT_DEPOSIT', 'UT_WITHDRAWAL']

// ---------- actions ----------

type Action = (c: DataClient, a: Args, caller: Caller) => Promise<unknown>

const actions: Record<string, Action> = {
  async createGroup(c, a, caller) {
    const pilot = (process.env.PILOT_CREATORS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    if (!pilot.includes(caller.email)) throw new RuleError('NOT_PILOT')
    const name = String(a.name ?? '').trim()
    const displayName = String(a.displayName ?? '').trim()
    if (!name || !displayName) throw new RuleError('VALIDATION', 'name')
    if (!FREQUENCIES.includes(a.frequency)) throw new RuleError('VALIDATION', 'frequency')
    const groupId = randomUUID()
    const started = now().toISOString()

    await cognito.send(new CreateGroupCommand({ GroupName: groupId, UserPoolId: process.env.AMPLIFY_AUTH_USERPOOL_ID }))
    await cognito.send(new AdminAddUserToGroupCommand({ GroupName: groupId, Username: caller.username, UserPoolId: process.env.AMPLIFY_AUTH_USERPOOL_ID }))

    await must(c.models.ConstitutionVersion.create({
      groupId,
      version: 1,
      contributionAmount: int(a.contributionAmount, 'contributionAmount', 1),
      frequency: a.frequency,
      deadlineDayOffset: int(a.deadlineDayOffset, 'deadlineDayOffset', 0, 30),
      lateFine: int(a.lateFine, 'lateFine'),
      welfareLevy: int(a.welfareLevy, 'welfareLevy'),
      signatoriesRequired: int(a.signatoriesRequired, 'signatoriesRequired', 2, 3),
      investedPercent: 0,
      exitRules: a.exitRules ?? null,
      effectiveFromCycle: 1,
    }))
    await must(c.models.Membership.create({ groupId, userId: caller.sub, displayName, email: caller.email, role: 'TREASURER', status: 'ACTIVE' }))
    await must(c.models.SavingsGroup.create({ groupId, name, phase: 'FOUNDATION', startedAt: started, constitutionVersion: 1, rotation: 1, rotationsCompleted: 0 }))
    return { groupId }
  },

  async inviteMember(c, a, caller) {
    const { group, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    const role = a.role as Role
    if (!ROLES.includes(role)) throw new RuleError('VALIDATION', 'role')
    if (role === 'TREASURER') {
      const err = roleChangeError(members, '__invitee__', 'TREASURER')
      if (err) throw new RuleError(err)
    }
    if (!groupHasRoom(members)) throw new RuleError('GROUP_FULL')
    const email = a.email ? String(a.email).trim().toLowerCase() : null
    const token = randomBytes(16).toString('hex')
    const invite = await must(c.models.Invite.create({
      groupId: group.groupId,
      groupName: group.name,
      email,
      token,
      role,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    }))
    if (!invite) throw new Error('invite not created')
    return { id: invite.id, link: `#/join/${invite.id}?t=${token}` }
  },

  async acceptInvite(c, a, caller) {
    const invite = await must(c.models.Invite.get({ id: a.inviteId }))
    if (!invite || invite.token !== a.token) throw new RuleError('NOT_FOUND')
    const { group, members } = await loadGroup(c, invite.groupId)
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

    await cognito.send(new AdminAddUserToGroupCommand({ GroupName: group.groupId, Username: caller.username, UserPoolId: process.env.AMPLIFY_AUTH_USERPOOL_ID }))
    // Joining after the payout order is drawn: wait for the next rotation (not due, not in order yet).
    const status = group.currentCycle ? 'WAITING' : 'ACTIVE'
    await must(c.models.Membership.create({ groupId: group.groupId, userId: caller.sub, displayName, email: caller.email, role: invite.role, status }))
    await must(c.models.Invite.update({ id: invite.id, status: 'ACCEPTED' }))
    return { groupId: group.groupId }
  },

  async assignRole(c, a, caller) {
    const { group, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    // After cycle 1, roles change only through a passed ROLE_CHANGE vote (applied in `vote`).
    if (group.currentCycle) throw new RuleError('NOT_APPROVED')
    const role = a.role as Role
    if (!ROLES.includes(role) || !members.some((m) => m.userId === a.userId)) throw new RuleError('VALIDATION', 'role')
    const err = roleChangeError(members, a.userId, role)
    if (err) throw new RuleError(err)
    await must(c.models.Membership.update({ groupId: group.groupId, userId: a.userId, role }))
    return { ok: true }
  },

  async drawPayoutOrder(c, a, caller) {
    const { group, constitution, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    if (group.currentCycle) throw new RuleError('LOCKED')
    const active = members.filter((m) => m.status === 'ACTIVE')
    if (active.length < MIN_MEMBERS) throw new RuleError('VALIDATION', `at least ${MIN_MEMBERS} members`)
    const seed = randomUUID()
    const order = drawOrder(active.map((m) => m.userId), seed)
    const startsAt = now()
    const { deadline } = cycleDates(startsAt, constitution.frequency, constitution.deadlineDayOffset)

    // Rules are versioned data (constitution III): the drawn order becomes version 2, effective cycle 1.
    const version = constitution.version + 1
    const { createdAt: _c, updatedAt: _u, ...rest } = constitution as typeof constitution & { createdAt?: string; updatedAt?: string }
    await must(c.models.ConstitutionVersion.create({ ...rest, version, payoutOrder: order, lotterySeed: seed, effectiveFromCycle: 1 }))
    for (const [i, userId] of order.entries()) {
      await must(c.models.Membership.update({ groupId: group.groupId, userId, payoutPosition: i + 1, joinedCycle: 1 }))
    }
    await must(c.models.Cycle.create({ groupId: group.groupId, number: 1, rotation: 1, startsAt: startsAt.toISOString(), deadline, recipientUserId: order[0], status: 'OPEN' }))
    await must(c.models.SavingsGroup.update({ groupId: group.groupId, currentCycle: 1, constitutionVersion: version }))
    return { order, seed }
  },

  async recordPayment(c, a, caller) {
    const id = checkId(a.id)
    const { group, constitution, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    const entries = await loadEntries(c, group.groupId)
    const existing = entries.filter((e) => e.paymentId === id)
    if (existing.length) return { parts: existing } // retry of an already-recorded payment

    if (!group.currentCycle) throw new RuleError('LOCKED')
    const cycle = await must(c.models.Cycle.get({ groupId: group.groupId, number: group.currentCycle }))
    if (!cycle) throw new RuleError('NOT_FOUND', 'cycle')
    const member = members.find((m) => m.userId === a.userId)
    if (!member) throw new RuleError('NOT_FOUND', 'member')
    const amount = int(a.amount, 'amount', 1)
    const { method, txn } = paymentFields(a)
    const recordedAt = String(a.recordedAt)
    checkRecordedAt(recordedAt, now(), group.startedAt)
    const receiptKey = checkReceiptKey(group.groupId, id, a.receiptKey)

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

    if (txn) await claimTxn(c, entries, group.groupId, method, txn, id)
    const syncedAt = now().toISOString()
    // ponytail: parts are written one by one; a crash mid-way leaves a partial payment that a retry
    // returns as-is. Upgrade path: one DynamoDB TransactWriteItems for all parts.
    const created: Entry[] = []
    for (const [i, p] of parts.entries()) {
      const entry = {
        id: `${id}#${i + 1}`, groupId: group.groupId, type: p.type, amount: p.amount, source: p.source ?? null,
        userId: member.userId, cycleNumber: cycle.number, paymentId: id, paymentMethod: method,
        transactionId: txn, receiptKey, recordedBy: caller.sub, recordedAt, syncedAt,
      }
      await must(c.models.LedgerEntry.create(entry))
      created.push(entry as Entry)
    }

    // Paid on the phone before the deadline but synced after the automatic fine (research R13).
    const fine = fineToReverse([...entries, ...created], group.groupId, member.userId, cycle.number, cycle.deadline, recordedAt, constitution.contributionAmount)
    if (fine) {
      await c.models.LedgerEntry.create({
        id: `rev#${fine}`, groupId: group.groupId, type: 'REVERSAL', amount: constitution.lateFine, reversesId: fine,
        userId: member.userId, cycleNumber: cycle.number, reason: 'paid before deadline, synced late',
        recordedBy: 'system', recordedAt: syncedAt, syncedAt,
      })
    }
    await must(c.models.Membership.update({ groupId: group.groupId, userId: member.userId, lastPaymentMethod: method }))
    return { parts: created, fineReversed: fine }
  },

  async recordEntry(c, a, caller) {
    const id = checkId(a.id)
    const { group, constitution, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    const entries = await loadEntries(c, group.groupId)
    const already = entries.find((e) => e.id === id)
    if (already) return { entry: already }
    if (!group.currentCycle) throw new RuleError('LOCKED')
    const recordedAt = String(a.recordedAt)
    checkRecordedAt(recordedAt, now(), group.startedAt)
    const amount = int(a.amount, 'amount', a.type === 'UT_VALUATION' ? 0 : 1)
    const { method, txn } = MOVES_MONEY.includes(a.type) ? paymentFields(a) : { method: null, txn: null }
    const receiptKey = checkReceiptKey(group.groupId, id, a.receiptKey)
    const cycles = await loadCycles(c, group.groupId)
    const cycle = cycles.find((x) => x.number === group.currentCycle)!
    const base = {
      id, groupId: group.groupId, amount, paymentMethod: method, transactionId: txn, receiptKey,
      recordedBy: caller.sub, recordedAt, syncedAt: now().toISOString(),
    }

    if (a.type === 'PAYOUT') {
      if (!payoutAllowed(members, entries, cycle.number, constitution.contributionAmount)) throw new RuleError('PAYOUT_BLOCKED')
      const potNow = pot(entries, cycle.number)
      if (amount !== potNow) throw new RuleError('VALIDATION', `payout must equal the pot (UGX ${potNow})`)
      if (txn) await claimTxn(c, entries, group.groupId, method!, txn, id)
      // FR-012: a recipient who opted in has the pot invested for them instead of paid out.
      const recipient = members.find((m) => m.userId === cycle.recipientUserId)
      const invest = !!recipient?.investPayout && !utLockReason(group.rotationsCompleted, members, constitution.signatoriesRequired)
      const entry = invest
        ? { ...base, type: 'UT_DEPOSIT', source: 'PAYOUT', userId: cycle.recipientUserId, cycleNumber: cycle.number }
        : { ...base, type: 'PAYOUT', userId: cycle.recipientUserId, cycleNumber: cycle.number }
      await must(c.models.LedgerEntry.create(entry))
      if (invest && !group.lastReviewAt) await must(c.models.SavingsGroup.update({ groupId: group.groupId, lastReviewAt: base.syncedAt }))
      await must(c.models.Cycle.update({ groupId: group.groupId, number: cycle.number, status: 'COMPLETE' }))
      const next = await openNextCycle(c, group, constitution, members, cycles, cycle)
      return { entry, nextCycle: next }
    }

    if (a.type === 'REFUND') {
      const member = members.find((m) => m.userId === a.userId)
      if (!member || member.status !== 'EXITED') throw new RuleError('VALIDATION', 'refunds are for exited members')
      const due = refundDue(entries, member.userId, cyclesWithoutPayoutTo(cycles, member.userId))
      if (amount > due) throw new RuleError('OVERPAYMENT', `refund due is UGX ${due}`)
      if (txn) await claimTxn(c, entries, group.groupId, method!, txn, id)
      const entry = { ...base, type: 'REFUND', userId: member.userId }
      await must(c.models.LedgerEntry.create(entry))
      return { entry }
    }

    // Welfare money moves only with a passed, unused proposal (FR-008).
    if (a.type === 'WELFARE_OUT' || a.type === 'WELFARE_COVER') {
      const proposal = a.refId ? await must(c.models.Proposal.get({ id: String(a.refId) })) : null
      if (!proposal || proposal.groupId !== group.groupId || proposal.kind !== a.type || proposal.status !== 'PASSED') throw new RuleError('NOT_APPROVED')
      if (proposalUsed(entries, proposal.id)) throw new RuleError('LOCKED', 'this vote has already been used')
      const p = parsePayload(proposal.payload)
      if (amount > Number(p.amount)) throw new RuleError('OVERPAYMENT', `the vote approved UGX ${p.amount}`)
      if (amount > welfare(entries)) throw new RuleError('VALIDATION', `the welfare fund holds UGX ${welfare(entries)}`)
      if (a.type === 'WELFARE_COVER') {
        const short = shortfall(entries, String(p.userId), cycle.number, constitution.contributionAmount)
        if (amount > short) throw new RuleError('OVERPAYMENT', `shortfall is UGX ${short}`)
      }
      if (txn) await claimTxn(c, entries, group.groupId, method!, txn, id)
      const entry = {
        ...base, type: a.type, refId: proposal.id, userId: (p.userId as string) ?? null,
        cycleNumber: a.type === 'WELFARE_COVER' ? cycle.number : null, reason: (p.reason as string) ?? null,
      }
      await must(c.models.LedgerEntry.create(entry))
      return { entry }
    }

    // Unit trust (FR-009): only after a clean rotation with a treasurer and enough signatories.
    if (a.type === 'UT_DEPOSIT' || a.type === 'UT_VALUATION' || a.type === 'UT_WITHDRAWAL') {
      const lock = utLockReason(group.rotationsCompleted, members, constitution.signatoriesRequired)
      if (lock) throw new RuleError('LOCKED', lock)
      let entry: Record<string, unknown> = { ...base, type: a.type }
      if (a.type === 'UT_DEPOSIT') {
        // Contribution and payout deposits come from recordPayment / PAYOUT; here only the welfare fund.
        if (amount > welfare(entries)) throw new RuleError('VALIDATION', `the welfare fund holds UGX ${welfare(entries)}`)
        entry = { ...entry, source: 'WELFARE' }
      }
      if (a.type === 'UT_WITHDRAWAL') {
        const request = a.refId ? await must(c.models.WithdrawalRequest.get({ id: String(a.refId) })) : null
        if (!request || request.groupId !== group.groupId || request.status !== 'APPROVED') throw new RuleError('NOT_APPROVED')
        if (amount !== request.amount) throw new RuleError('VALIDATION', `the request was for UGX ${request.amount}`)
        entry = { ...entry, refId: request.id, reason: request.reason }
      }
      if (txn) await claimTxn(c, entries, group.groupId, method!, txn, id)
      await must(c.models.LedgerEntry.create(entry as never))
      if (a.type === 'UT_WITHDRAWAL') await must(c.models.WithdrawalRequest.update({ id: String(a.refId), status: 'EXECUTED' }))
      // A statement value is the quarterly review (FR-011); the first deposit starts the clock.
      if (a.type === 'UT_VALUATION') await must(c.models.SavingsGroup.update({ groupId: group.groupId, lastReviewAt: base.syncedAt, reviewDue: false }))
      else if (!group.lastReviewAt) await must(c.models.SavingsGroup.update({ groupId: group.groupId, lastReviewAt: base.syncedAt }))
      return { entry }
    }

    throw new RuleError('VALIDATION', `type ${a.type}`)
  },

  async propose(c, a, caller) {
    const { group, members } = await loadGroup(c, a.groupId)
    const eligible = eligibleAt(members)
    if (!eligible.includes(caller.sub)) throw new RuleError('NOT_ELIGIBLE')
    const kind = String(a.kind)
    if (!PROPOSAL_KINDS.includes(kind as never)) throw new RuleError('VALIDATION', 'kind')
    const payload = parsePayload(a.payload)
    if (kind === 'INVESTED_PERCENT' && !isYearOld(group.startedAt, now())) throw new RuleError('LOCKED', 'the group is not 12 months old yet')
    if (kind === 'RULE_CHANGE') for (const k of Object.keys(payload)) if (!(RULE_FIELDS as readonly string[]).includes(k)) delete payload[k]
    const err = proposalError(kind, payload, members)
    if (err) throw new RuleError(err === 'TREASURER_LIMIT' ? err : 'VALIDATION', err === 'TREASURER_LIMIT' ? undefined : err)
    const proposal = await must(c.models.Proposal.create({
      groupId: group.groupId, kind, payload: JSON.stringify(payload), status: 'OPEN', createdBy: caller.sub,
      closesAt: new Date(Date.now() + VOTE_DAYS * 86_400_000).toISOString(),
      eligibleUserIds: eligible, eligibleCount: eligible.length, yesCount: 0, noCount: 0,
    }))
    return { proposal }
  },

  async vote(c, a, caller) {
    const proposal = await must(c.models.Proposal.get({ id: String(a.proposalId) }))
    if (!proposal) throw new RuleError('NOT_FOUND')
    const { group, members } = await loadGroup(c, proposal.groupId)
    if (!members.some((m) => m.userId === caller.sub)) throw new RuleError('FORBIDDEN')
    if (proposal.status !== 'OPEN' || proposal.closesAt <= now().toISOString()) throw new RuleError('CLOSED')
    if (!proposal.eligibleUserIds.includes(caller.sub)) throw new RuleError('NOT_ELIGIBLE')
    const id = `${proposal.id}#${caller.sub}`
    if (await must(c.models.Vote.get({ id }))) throw new RuleError('ALREADY_VOTED')
    const { errors } = await c.models.Vote.create({ id, groupId: group.groupId, proposalId: proposal.id, userId: caller.sub, yes: !!a.yes })
    if (errors?.length) throw new RuleError('ALREADY_VOTED') // a double tap that lost the race

    // Recount from the votes themselves, so two members voting at once can't lose a vote.
    const votes = await listAll((nextToken) => c.models.Vote.listVoteByProposalId({ proposalId: proposal.id }, { nextToken, limit: 1000 }))
    const yesCount = votes.filter((v) => v.yes).length
    const noCount = votes.length - yesCount
    const status = decide(yesCount, noCount, proposal.eligibleCount)
    let result: string | null = null
    if (status === 'PASSED') result = await applyPassed(c, group, members, proposal.kind, parsePayload(proposal.payload))
    const updated = await must(c.models.Proposal.update({
      id: proposal.id, yesCount, noCount, status, result,
      ...(status === 'OPEN' ? {} : { decidedAt: now().toISOString() }),
    }))
    return { proposal: updated }
  },

  async requestWithdrawal(c, a, caller) {
    const { group, constitution, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    const lock = utLockReason(group.rotationsCompleted, members, constitution.signatoriesRequired)
    if (lock) throw new RuleError('LOCKED', lock)
    const amount = int(a.amount, 'amount', 1)
    const value = utValue(await loadEntries(c, group.groupId))
    if (value != null && amount > value) throw new RuleError('VALIDATION', `the last statement value is UGX ${value}`)
    const reason = String(a.reason ?? '').trim()
    if (!reason) throw new RuleError('VALIDATION', 'reason')
    const request = await must(c.models.WithdrawalRequest.create({ groupId: group.groupId, amount, reason, status: 'PENDING', requestedBy: caller.sub }))
    return { request }
  },

  async approveWithdrawal(c, a, caller) {
    const request = await must(c.models.WithdrawalRequest.get({ id: String(a.requestId) }))
    if (!request) throw new RuleError('NOT_FOUND')
    const { constitution, members } = await loadGroup(c, request.groupId)
    requireRole(members, caller.sub, ['SIGNATORY']) // never the treasurer (FR-010a)
    if (request.status === 'EXECUTED') throw new RuleError('CLOSED')
    const id = `${request.id}#${caller.sub}`
    if (await must(c.models.Approval.get({ id }))) throw new RuleError('ALREADY_APPROVED')
    const { errors } = await c.models.Approval.create({ id, groupId: request.groupId, requestId: request.id, signatoryUserId: caller.sub })
    if (errors?.length) throw new RuleError('ALREADY_APPROVED')
    const approvals = await listAll((nextToken) => c.models.Approval.listApprovalByRequestId({ requestId: request.id }, { nextToken, limit: 1000 }))
    const signatories = new Set(members.filter((m) => m.role === 'SIGNATORY' && m.status !== 'EXITED').map((m) => m.userId))
    const count = approvalsCount(approvals.filter((x) => signatories.has(x.signatoryUserId)))
    const status = count >= constitution.signatoriesRequired ? 'APPROVED' : 'PENDING'
    if (status !== request.status) await must(c.models.WithdrawalRequest.update({ id: request.id, status }))
    return { approvals: count, status }
  },

  async setInvestPayout(c, a, caller) {
    const { group, members } = await loadGroup(c, a.groupId)
    const me = members.find((m) => m.userId === caller.sub && m.status !== 'EXITED')
    if (!me) throw new RuleError('FORBIDDEN')
    if (a.investPayout && !isYearOld(group.startedAt, now())) throw new RuleError('LOCKED', 'the group is not 12 months old yet')
    await must(c.models.Membership.update({ groupId: group.groupId, userId: caller.sub, investPayout: !!a.investPayout }))
    return { investPayout: !!a.investPayout }
  },

  async reverseEntry(c, a, caller) {
    const id = checkId(a.id)
    const { group, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    const entries = await loadEntries(c, group.groupId)
    const already = entries.find((e) => e.id === id)
    if (already) return { entry: already }
    const reason = String(a.reason ?? '').trim()
    if (!reason) throw new RuleError('VALIDATION', 'reason')
    const recordedAt = String(a.recordedAt)
    checkRecordedAt(recordedAt, now(), group.startedAt)
    const targets = entries.filter((e) => e.id === a.targetId || e.paymentId === a.targetId)
    if (!targets.length) throw new RuleError('NOT_FOUND')
    if (targets.some((t) => t.type === 'REVERSAL' || t.type === 'PAYOUT')) throw new RuleError('LOCKED', 'payouts and reversals cannot be reversed')
    if (isReversed(entries, a.targetId) || targets.some((t) => isReversed(entries, t.id) || (t.paymentId && isReversed(entries, t.paymentId)))) {
      throw new RuleError('ALREADY_REVERSED')
    }
    const entry = {
      id, groupId: group.groupId, type: 'REVERSAL', amount: targets.reduce((s, t) => s + t.amount, 0),
      reversesId: a.targetId, userId: targets[0].userId, cycleNumber: targets[0].cycleNumber, reason,
      recordedBy: caller.sub, recordedAt, syncedAt: now().toISOString(),
    }
    await must(c.models.LedgerEntry.create(entry))
    // Free the transaction id so the corrected payment can be recorded (research R4).
    const t = targets.find((x) => x.transactionId && x.paymentMethod)
    if (t) await c.models.TxnRef.delete({ id: txnKey(group.groupId, String(t.paymentMethod), String(t.transactionId)) })
    return { entry }
  },

  async exitMember(c, a, caller) {
    const { group, constitution, members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    const member = members.find((m) => m.userId === a.userId)
    if (!member) throw new RuleError('NOT_FOUND')
    if (member.status === 'EXITING' || member.status === 'EXITED') return { status: member.status } // retry
    const cycles = await loadCycles(c, group.groupId)
    const received = receivedThisRotation(cycles, group.rotation)
    const status = member.status === 'WAITING' ? 'EXITED' : exitStatus(received.has(member.userId))

    // Leaving before their payout while they are this cycle's recipient: hand the cycle to the next person.
    const open = cycles.find((x) => x.number === group.currentCycle && x.status === 'OPEN')
    if (status === 'EXITED' && open?.recipientUserId === member.userId) {
      const after = members.map((m) => (m.userId === member.userId ? { ...m, status } : m))
      const next = nextRecipient(constitution.payoutOrder?.filter(Boolean) as string[] ?? [], after, received)
      if (!next) throw new RuleError('LOCKED', 'last recipient of the rotation cannot exit before the payout')
      await must(c.models.Cycle.update({ groupId: group.groupId, number: open.number, recipientUserId: next }))
    }
    await must(c.models.Membership.update({ groupId: group.groupId, userId: member.userId, status, payoutPosition: status === 'EXITED' ? null : member.payoutPosition }))
    return { status }
  },

  async getReceiptUploadUrl(c, a, caller) {
    const id = checkId(a.id)
    const { members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['TREASURER'])
    const key = `receipts/${a.groupId}/${id}.jpg`
    const post = await createPresignedPost(s3, {
      Bucket: process.env.RECEIPTS_BUCKET!,
      Key: key,
      Expires: 300,
      Fields: { 'Content-Type': 'image/jpeg' },
      Conditions: [['content-length-range', 1, 1_048_576], ['eq', '$Content-Type', 'image/jpeg']],
    })
    return { key, url: post.url, fields: post.fields }
  },

  async getReceiptUrl(c, a, caller) {
    const { members } = await loadGroup(c, a.groupId)
    requireRole(members, caller.sub, ['MEMBER', 'TREASURER', 'SIGNATORY'])
    const key = String(a.receiptKey ?? '')
    if (!key.startsWith(`receipts/${a.groupId}/`) || key.includes('..')) throw new RuleError('FORBIDDEN')
    const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.RECEIPTS_BUCKET!, Key: key }), { expiresIn: 300 })
    return { url }
  },
}

// ---------- vote helpers ----------

function parsePayload(v: unknown): Record<string, unknown> {
  const p = typeof v === 'string' ? JSON.parse(v) : v
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new RuleError('VALIDATION', 'payload')
  return { ...(p as Record<string, unknown>) }
}

/**
 * Side effects of a passed vote. Rule and invested-percent changes start next cycle; role changes
 * apply now. Welfare votes only unlock recordEntry (refId). Returns why it could not apply, if so.
 */
async function applyPassed(
  c: DataClient,
  group: { groupId: string; currentCycle?: number | null },
  members: { userId: string; role: string; status: string }[],
  kind: string,
  p: Record<string, unknown>,
): Promise<string | null> {
  if (kind === 'RULE_CHANGE') await addVersion(c, group, p)
  if (kind === 'INVESTED_PERCENT') await addVersion(c, group, { investedPercent: p.investedPercent })
  if (kind === 'ROLE_CHANGE') {
    const err = roleChangeError(members, String(p.userId), p.role as Role) // roles may have moved since the proposal
    if (err) return err
    await must(c.models.Membership.update({ groupId: group.groupId, userId: String(p.userId), role: String(p.role) }))
  }
  return null
}

// ---------- rotation helpers ----------

type CycleRow = { number: number; rotation: number; recipientUserId: string; status: string; startsAt: string }

const receivedThisRotation = (cycles: CycleRow[], rotation: number) =>
  new Set(cycles.filter((x) => x.rotation === rotation && x.status === 'COMPLETE').map((x) => x.recipientUserId))

/** Cycles of rotations in which this member did not receive a payout (their refundable contributions). */

/**
 * After a payout: open the next cycle, or end the rotation (FR-016): EXITING → EXITED,
 * WAITING → ACTIVE and appended to the payout order, rotationsCompleted++.
 */
async function openNextCycle(
  c: DataClient,
  group: { groupId: string; rotation: number; rotationsCompleted: number; constitutionVersion: number },
  constitution: Record<string, any>,
  members: { userId: string; role: string; status: string; displayName: string }[],
  cycles: CycleRow[],
  done: CycleRow,
) {
  const received = receivedThisRotation(cycles, group.rotation)
  received.add(done.recipientUserId)
  const number = done.number + 1
  // A rule change passed during the finished cycle takes effect now (FR-004).
  const latest = await latestConstitution(c, group.groupId)
  if (latest.version > group.constitutionVersion && latest.effectiveFromCycle <= number) {
    constitution = latest
    group = { ...group, constitutionVersion: latest.version }
    await must(c.models.SavingsGroup.update({ groupId: group.groupId, constitutionVersion: latest.version }))
  }
  let order: string[] = (constitution.payoutOrder ?? []).filter(Boolean)
  let rotation = group.rotation
  let roster = members
  let recipient = nextRecipient(order, roster, received)

  if (!recipient) {
    rotation += 1
    roster = members.map((m) => ({
      ...m,
      status: m.status === 'EXITING' ? 'EXITED' : m.status === 'WAITING' ? 'ACTIVE' : m.status,
    }))
    for (const m of roster) {
      const before = members.find((x) => x.userId === m.userId)!
      if (before.status !== m.status) {
        await must(c.models.Membership.update({ groupId: group.groupId, userId: m.userId, status: m.status, ...(m.status === 'ACTIVE' ? { joinedCycle: number } : {}) }))
      }
    }
    const newcomers = roster.filter((m) => m.status === 'ACTIVE' && !order.includes(m.userId)).map((m) => m.userId)
    order = order.filter((u) => roster.find((m) => m.userId === u)?.status === 'ACTIVE').concat(newcomers)
    let version = group.constitutionVersion
    if (newcomers.length || order.length !== (constitution.payoutOrder ?? []).length) {
      version += 1
      const { createdAt: _c, updatedAt: _u, ...rest } = constitution
      await must(c.models.ConstitutionVersion.create({ ...rest, version, payoutOrder: order, effectiveFromCycle: number } as never))
    }
    await must(c.models.SavingsGroup.update({
      groupId: group.groupId, rotation, rotationsCompleted: group.rotationsCompleted + 1,
      phase: 'SAFETY_NET', constitutionVersion: version,
    }))
    recipient = nextRecipient(order, roster, new Set())
    if (!recipient) return null // nobody left to pay out to
  }

  const prevDates = cycleDates(new Date(done.startsAt), constitution.frequency, constitution.deadlineDayOffset)
  const startsAt = new Date(Math.max(Date.parse(prevDates.nextStart), Date.now()))
  const { deadline } = cycleDates(startsAt, constitution.frequency, constitution.deadlineDayOffset)
  await must(c.models.Cycle.create({ groupId: group.groupId, number, rotation, startsAt: startsAt.toISOString(), deadline, recipientUserId: recipient, status: 'OPEN' }))
  await must(c.models.SavingsGroup.update({ groupId: group.groupId, currentCycle: number }))
  return { number, recipient, deadline }
}

