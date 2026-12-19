// Cron (every 15 min, research R5): automatic late fines, invite expiry, vote expiry and the
// quarterly unit-trust review reminder. Every job is idempotent: fine ids are deterministic and
// inserted with OR IGNORE, so a re-run can never fine twice.
import { env } from 'cloudflare:workers'
import type { Constitution, Cycle, Group, LedgerRow, Membership } from '../types'
import { all, one, writeGroup } from './db.server'
import { fineId, lateMembers } from './rules'

export async function runJobs(at: Date) {
  const nowIso = at.toISOString()

  // ponytail: scans OPEN cycles past deadline — an index covers it; fine well past pilot scale.
  const due = await all<Cycle>('SELECT * FROM cycle WHERE status = ? AND deadline <= ? AND fines_applied_at IS NULL', 'OPEN', nowIso)
  for (const cycle of due) {
    await writeGroup(cycle.groupId, async (tx) => {
      const group = await one<Group>('SELECT * FROM savings_group WHERE group_id = ?', cycle.groupId)
      const fresh = await one<Cycle>('SELECT * FROM cycle WHERE group_id = ? AND number = ?', cycle.groupId, cycle.number)
      if (!group || fresh?.finesAppliedAt) return
      const constitution = await one<Constitution>('SELECT * FROM constitution_version WHERE group_id = ? AND version = ?', group.groupId, group.constitutionVersion)
      if (constitution && constitution.lateFine > 0) {
        const members = await all<Membership>('SELECT * FROM membership WHERE group_id = ?', group.groupId)
        const entries = await all<LedgerRow>('SELECT * FROM ledger_entry WHERE group_id = ?', group.groupId)
        for (const m of lateMembers(members, entries, cycle.number, constitution.contributionAmount)) {
          tx.insert('ledger_entry', {
            id: fineId(group.groupId, cycle.number, m.userId), groupId: group.groupId, type: 'FINE', amount: constitution.lateFine,
            userId: m.userId, cycleNumber: cycle.number, reason: 'late at deadline', recordedBy: 'system', recordedAt: nowIso, syncedAt: nowIso,
          }, { orIgnore: true })
        }
      }
      tx.update('cycle', { groupId: cycle.groupId, number: cycle.number }, { finesAppliedAt: nowIso })
    })
  }

  // Single-row status changes on rows nobody else edits at that moment: no write guard needed.
  const invites = await env.DB.prepare("UPDATE invite SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at <= ?").bind(nowIso).run()
  // Votes still undecided after 7 days fail: non-voters count as no (FR-004a).
  const votes = await env.DB.prepare("UPDATE proposal SET status = 'REJECTED', decided_at = ? WHERE status = 'OPEN' AND closes_at <= ?").bind(nowIso, nowIso).run()
  // Quarterly review (FR-011): last_review_at starts with the first unit-trust deposit, resets on a valuation.
  const reviewBefore = new Date(at.getTime() - 90 * 86_400_000).toISOString()
  const reviews = await env.DB.prepare('UPDATE savings_group SET review_due = 1 WHERE last_review_at <= ? AND review_due = 0').bind(reviewBefore).run()

  const summary = { finedCycles: due.length, expiredInvites: invites.meta.changes, expiredVotes: votes.meta.changes, reviewsDue: reviews.meta.changes }
  console.log(JSON.stringify({ msg: 'cron done', ...summary }))
  return summary
}
