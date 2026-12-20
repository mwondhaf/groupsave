// Joining a group: before a payout waits for the next rotation; after a payout joins now and takes a turn at the end.
import { beforeEach, describe, expect, it } from 'vitest'
import { actions } from '../src/server/actions.server'
import { sqlite } from './d1-stub'

const G = 'group-join-1'
const A = { sub: 'user-a-0001', email: 'a@example.test' }
const B = { sub: 'user-b-0002', email: 'b@example.test' }
const now = () => new Date().toISOString()

function setup(currentCycle: number | null, rotationsCompleted = 0) {
  sqlite.exec(`DELETE FROM invite; DELETE FROM loan_seconder; DELETE FROM savings_loan; DELETE FROM ledger_entry; DELETE FROM group_write;
    DELETE FROM cycle; DELETE FROM membership; DELETE FROM constitution_version; DELETE FROM savings_group; DELETE FROM "user"`)
  for (const [u, name] of [[A, 'Alice'], [B, 'Bob']] as const) {
    sqlite.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)').run(u.sub, name, u.email, now(), now())
  }
  sqlite.prepare(`INSERT INTO savings_group (group_id, name, currency, phase, started_at, constitution_version, rotation, rotations_completed, current_cycle)
    VALUES (?, 'Join group', 'UGX', 'FOUNDATION', '2020-01-01T00:00:00.000Z', 1, 1, ?, ?)`).run(G, rotationsCompleted, currentCycle)
  sqlite.prepare(`INSERT INTO constitution_version (group_id, version, contribution_amount, frequency, deadline_day_offset, late_fine, welfare_levy, signatories_required, payout_order, effective_from_cycle)
    VALUES (?, 1, 50000, 'MONTHLY', 7, 0, 0, 2, ?, 1)`).run(G, JSON.stringify([A.sub, B.sub]))
  const add = (u: { sub: string; email: string }, name: string, role: string) =>
    sqlite.prepare(`INSERT INTO membership (group_id, user_id, display_name, email, role, status, joined_cycle, payout_position) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 1, ?)`)
      .run(G, u.sub, name, u.email, role, role === 'TREASURER' ? 1 : 2)
  add(A, 'Alice', 'TREASURER')
  add(B, 'Bob', 'MEMBER')
}

function addCycle(number: number, status: 'OPEN' | 'COMPLETE', recipient: string) {
  sqlite.prepare(`INSERT INTO cycle (group_id, number, rotation, starts_at, deadline, recipient_user_id, status)
    VALUES (?, ?, 1, ?, ?, ?, ?)`).run(G, number, '2026-01-01T00:00:00.000Z', '2026-01-08T00:00:00.000Z', recipient, status)
}

const member = (userId: string) => sqlite.prepare('SELECT status, joined_cycle AS joinedCycle, payout_position AS pos FROM membership WHERE group_id = ? AND user_id = ?').get(G, userId) as { status: string; joinedCycle: number | null; pos: number | null }
const order = () => JSON.parse((sqlite.prepare('SELECT payout_order AS o FROM constitution_version WHERE group_id = ? ORDER BY version DESC LIMIT 1').get(G) as { o: string }).o) as string[]

describe('joining after a payout', () => {
  beforeEach(() => setup(1))

  it('before any payout in the rotation, a new member waits for the next rotation', async () => {
    addCycle(1, 'OPEN', A.sub)
    const res = await actions.addMember({ groupId: G, displayName: 'Newbie' }, A) as { userId: string; status: string }
    expect(res.status).toBe('WAITING')
    expect(member(res.userId)).toMatchObject({ status: 'WAITING', joinedCycle: null, pos: null })
    expect(order()).toEqual([A.sub, B.sub])
  })

  it('after a payout, a new member joins now, pays from the open cycle and takes a turn at the end', async () => {
    setup(2)
    addCycle(1, 'COMPLETE', A.sub)
    addCycle(2, 'OPEN', B.sub)
    const res = await actions.addMember({ groupId: G, displayName: 'Newbie' }, A) as { userId: string; status: string }
    expect(res.status).toBe('ACTIVE')
    expect(member(res.userId)).toMatchObject({ status: 'ACTIVE', joinedCycle: 2, pos: 3 })
    expect(order()).toEqual([A.sub, B.sub, res.userId])
    const reg = await actions.getRegister({ groupId: G }, A)
    expect(reg.constitution.payoutOrder).toEqual([A.sub, B.sub, res.userId])
    expect(reg.group.constitutionVersion).toBe(2)
  })

  it('accepting an invite after a payout joins active too', async () => {
    setup(2)
    addCycle(1, 'COMPLETE', A.sub)
    addCycle(2, 'OPEN', B.sub)
    const inviteId = crypto.randomUUID()
    sqlite.prepare(`INSERT INTO invite (id, group_id, group_name, token, role, status, expires_at) VALUES (?, ?, 'Join group', 'tok', 'MEMBER', 'PENDING', ?)`)
      .run(inviteId, G, new Date(Date.now() + 86_400_000).toISOString())
    const newcomer = { sub: 'user-c-0003', email: 'c@example.test' }
    sqlite.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)').run(newcomer.sub, 'Cara', newcomer.email, now(), now())
    const res = await actions.acceptInvite({ inviteId, token: 'tok', displayName: 'Cara' }, newcomer) as { groupId: string; status: string }
    expect(res.status).toBe('ACTIVE')
    expect(member(newcomer.sub)).toMatchObject({ status: 'ACTIVE', joinedCycle: 2, pos: 3 })
    expect(order()).toEqual([A.sub, B.sub, newcomer.sub])
  })

  it('a member added between rounds starts paying when the next round starts', async () => {
    setup(null, 1)
    addCycle(1, 'COMPLETE', A.sub)
    addCycle(2, 'COMPLETE', B.sub)
    const res = await actions.addMember({ groupId: G, displayName: 'Between' }, A) as { userId: string; status: string }
    expect(res.status).toBe('ACTIVE')
    await actions.startNextRound({ groupId: G, redraw: false }, A)
    expect(member(res.userId)).toMatchObject({ status: 'ACTIVE', joinedCycle: 3, pos: 3 })
  })
})
