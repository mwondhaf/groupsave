// scheduler (every 15 min): automatic late fines, vote expiry, invite expiry and the quarterly
// unit-trust review reminder (research R5).
// Every job is idempotent: deterministic fine ids mean a re-run cannot fine twice.
import { dataClient, listAll, must } from '../shared/data-client'
import { fineId, lateMembers, type Entry } from '../record-entry/rules'

export const handler = async () => {
  const c = await dataClient()
  const nowIso = new Date().toISOString()

  // ponytail: scans with filters — fine at pilot scale; add a status/deadline GSI past ~1k groups.
  const due = await listAll((nextToken) =>
    c.models.Cycle.list({ filter: { status: { eq: 'OPEN' }, deadline: { le: nowIso } }, nextToken, limit: 1000 }),
  )
  for (const cycle of due.filter((x) => !x.finesAppliedAt)) {
    const group = await must(c.models.SavingsGroup.get({ groupId: cycle.groupId }))
    if (!group) continue
    const constitution = await must(c.models.ConstitutionVersion.get({ groupId: group.groupId, version: group.constitutionVersion }))
    if (!constitution) continue
    if (constitution.lateFine > 0) {
      const members = await listAll((nextToken) => c.models.Membership.list({ groupId: group.groupId, nextToken, limit: 1000 }))
      const entries = (await listAll((nextToken) =>
        c.models.LedgerEntry.entriesByGroup({ groupId: group.groupId }, { nextToken, limit: 1000 }),
      )) as unknown as Entry[]
      for (const m of lateMembers(members, entries, cycle.number, constitution.contributionAmount)) {
        // Create fails harmlessly if this fine already exists (re-run after a partial failure).
        await c.models.LedgerEntry.create({
          id: fineId(group.groupId, cycle.number, m.userId),
          groupId: group.groupId, type: 'FINE', amount: constitution.lateFine, userId: m.userId,
          cycleNumber: cycle.number, reason: 'late at deadline', recordedBy: 'system', recordedAt: nowIso, syncedAt: nowIso,
        })
      }
    }
    await must(c.models.Cycle.update({ groupId: cycle.groupId, number: cycle.number, finesAppliedAt: nowIso }))
  }

  const expired = await listAll((nextToken) =>
    c.models.Invite.list({ filter: { status: { eq: 'PENDING' }, expiresAt: { le: nowIso } }, nextToken, limit: 1000 }),
  )
  for (const inv of expired) await must(c.models.Invite.update({ id: inv.id, status: 'EXPIRED' }))

  // Votes still undecided after 7 days fail: non-voters count as no (FR-004a).
  const closed = await listAll((nextToken) =>
    c.models.Proposal.list({ filter: { status: { eq: 'OPEN' }, closesAt: { le: nowIso } }, nextToken, limit: 1000 }),
  )
  for (const p of closed) await must(c.models.Proposal.update({ id: p.id, status: 'REJECTED', decidedAt: nowIso }))

  // Quarterly review (FR-011): lastReviewAt starts with the first unit-trust deposit, resets on a valuation.
  const reviewBefore = new Date(Date.now() - 90 * 86_400_000).toISOString()
  const overdue = await listAll((nextToken) =>
    c.models.SavingsGroup.list({ filter: { lastReviewAt: { le: reviewBefore }, reviewDue: { ne: true } }, nextToken, limit: 1000 }),
  )
  for (const g of overdue) await must(c.models.SavingsGroup.update({ groupId: g.groupId, reviewDue: true }))

  return { finedCycles: due.length, expiredInvites: expired.length, expiredVotes: closed.length, reviewsDue: overdue.length }
}
