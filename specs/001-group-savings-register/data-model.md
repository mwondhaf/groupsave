# Data Model: Group Savings Register

D1 (SQLite) tables, snake_case columns (`groupId` below = `group_id`). All amounts are INTEGER
UGX. Timestamps ISO-8601 UTC text (shown in Africa/Kampala). Every group table has `group_id`
and is read only through server functions that first check membership (research R1). Only
server functions in `src/server/actions.ts` (user actions) and the cron job
`src/server/jobs.ts` (fines, fine reversals, vote/invite expiry, review flags) write. Users,
sessions and verification codes are Better Auth's own tables (`user`, `session`, `account`,
`verification`); `user.id` is the `userId` used everywhere below.

## SavingsGroup
| Field | Type | Rules |
|---|---|---|
| id | TEXT PK | UUID |
| name | string | required |
| phase | FOUNDATION / SAFETY_NET / CONTROLLED_GROWTH | derived by gates, stored for display |
| startedAt | datetime | 12-month gate |
| constitutionVersion | int | current version |
| rotationsCompleted | int | ≥1 unlocks SAFETY_NET |
| lastReviewAt | datetime? | set by the first unit-trust deposit, then by every UT_VALUATION |
| reviewDue | bool | set by the cron job when > 90 days |
| writeSeq | int | write guard counter (research R4), starts at 0 |

Members (ACTIVE + EXITING): 2–30 (FR-002a). Creating a group requires the creator's email on the
pilot list (FR-002b).

## ConstitutionVersion
`groupId, version, contributionAmount (int>0), frequency (WEEKLY|FORTNIGHTLY|MONTHLY),
deadlineDayOffset (int), lateFine (int≥0; 0 = no fines), welfareLevy (int≥0),
signatoriesRequired (2|3), investedPercent (0–100, 0 until 12 months), exitRules (text),
payoutOrder (userId[]), lotterySeed (string?), effectiveFromCycle (int)`. Immutable; a change
creates version+1.

## Invite
| Field | Type | Rules |
|---|---|---|
| id | TEXT PK | |
| groupId | TEXT | |
| email | string? | set → only a user signed in with this email can accept; listed on that user's home screen |
| token | string | random, single use; in invite link `/join/{id}?t={token}` |
| role | MEMBER / TREASURER / SIGNATORY | role rules apply on accept |
| status | PENDING / ACCEPTED / EXPIRED | |
| expiresAt | datetime | createdAt + 14 days |

## Membership
| Field | Type | Rules |
|---|---|---|
| groupId, userId, displayName | | |
| role | MEMBER / TREASURER / SIGNATORY | exactly one per member, so treasurer ≠ signatory; 1–2 TREASURERs per group |
| status | ACTIVE / EXITING / EXITED / WAITING | see Exit; WAITING = joined after cycle 1, pays and enters the payout order from the next rotation |
| payoutPosition | int? | null after a pre-payout exit |
| investPayout | bool | Phase 3 opt-in |
| lastPaymentMethod | enum? | pre-fills "Paid in full" (FR-023) |

**Exit (FR-016)**: already received pot → EXITING, contributions still due, becomes EXITED when
the rotation's last payout is recorded. Not yet received → EXITED now, slot removed, "refund due"
shown until the treasurer records the REFUND.

## Cycle
`groupId, number, startsAt, deadline, recipientUserId, status (OPEN|COMPLETE), finesAppliedAt?`.
OPEN → COMPLETE only when PAYOUT is recorded, allowed only when every member due is fully paid.

## Payment (grouping, not a separate table)
A member's pay-in is one `recordPayment` call with id `paymentId`. The server creates its parts as
ledger entries with ids `{paymentId}#1`, `#2`, … all carrying `paymentId`, method, transactionId
and receiptKey. Allocation order: current-cycle contribution outstanding → levy outstanding →
unpaid fines (oldest first) → unpaid welfare cover → remainder = OVERPAYMENT.
With `investedPercent > 0`, the contribution part is itself split into CONTRIBUTION (pot share)
and UT_DEPOSIT (`source = CONTRIBUTION`) so that the member's invested total for the cycle =
floor(paidThisCycle × investedPercent / 100) (computed cumulatively — no rounding drift).

## LedgerEntry (append-only)
| Field | Type | Rules |
|---|---|---|
| id | ID | client-generated payment/entry id (retry-safe); payment parts `{paymentId}#n`; fines `fine#{groupId}#{cycle}#{userId}` |
| groupId, cycleNumber?, userId? | ids | |
| paymentId? | ID | set on all parts of a payment |
| type | see below | |
| amount | int > 0 | direction implied by type |
| source? | WELFARE / CONTRIBUTION / PAYOUT | UT_DEPOSIT only |
| paymentMethod? | CASH / MTN_MOMO / AIRTEL_MONEY / BANK | required on money in/out types |
| transactionId? | string | required for MTN_MOMO / AIRTEL_MONEY; trimmed, upper-cased |
| receiptKey? | string | `receipts/{groupId}/{paymentId or id}.jpg`, set at creation only |
| reversesId?, reason? | | REVERSAL requires both |
| refId? | | proposal / withdrawal that authorised it |
| recordedBy | userId or `system` | |
| recordedAt | datetime | device time; ≤ syncedAt + 5 min and ≥ cycle start |
| syncedAt | datetime | server time |

| Type | Money | Effect |
|---|---|---|
| CONTRIBUTION | in | pot share of a contribution |
| LEVY | in | welfare |
| FINE | charge (no money) | member owes fine |
| FINE_PAYMENT | in | welfare; reduces fine owed |
| WELFARE_COVER | internal | welfare → pot for a short member (needs passed vote); member owes cover |
| COVER_REPAYMENT | in | welfare; reduces cover owed |
| PAYOUT | out | pot → recipient |
| REFUND | out | to a member who exited before payout |
| WELFARE_OUT | out | welfare payout to a member (needs passed vote) |
| UT_DEPOSIT | internal | welfare / contribution share / invested payout → unit trust |
| UT_WITHDRAWAL | out | unit trust → group (needs signatory approval) |
| UT_VALUATION | none | statement value |
| REVERSAL | — | cancels `reversesId` (a payment's parts are reversed together) |

## txn_ref (transaction-ID uniqueness)
`group_id, payment_method, transaction_id, payment_id` with `UNIQUE (group_id, payment_method,
transaction_id)`. Inserted in the same batch as the payment's parts; deleted in the same batch
as that payment's REVERSAL (the ledger itself is never changed).

## group_write (write guard, research R4)
`group_id, seq` PRIMARY KEY `(group_id, seq)`. Every write batch inserts `writeSeq + 1` first; a
concurrent writer that read the same `writeSeq` fails the key and its whole batch rolls back.
Ceiling: one row per write; prune rows older than 90 days in the cron job if it ever matters.

## Keys and constraints (replace the old function checks)
- `ledger_entry.id` PRIMARY KEY (client UUID / `{paymentId}#n` / `fine#…`) → retries are no-ops.
- `vote` PRIMARY KEY `(proposal_id, user_id)`; `approval` PRIMARY KEY `(request_id, signatory_user_id)`.
- `membership` PRIMARY KEY `(group_id, user_id)`; `constitution_version` PRIMARY KEY `(group_id, version)`;
  `cycle` PRIMARY KEY `(group_id, number)`.
- Indexes: every table on `group_id`; `ledger_entry (group_id, cycle_number)`; `invite (email)`.

## Language
No profile table: the language is a `locale` column on Better Auth's `user` table
(`additionalFields`) and `localStorage` before sign-in; the display name lives on each `membership`.

## Derived values (pure functions in `rules.ts`, reversed entries excluded)
- `paidThisCycle(m) = Σ CONTRIBUTION + Σ UT_DEPOSIT(source=CONTRIBUTION) + Σ WELFARE_COVER` (m, cycle)
- `pot(cycle) = Σ CONTRIBUTION + Σ WELFARE_COVER − Σ PAYOUT` (cycle)
- `welfare = Σ LEVY + Σ FINE_PAYMENT + Σ COVER_REPAYMENT − Σ WELFARE_OUT − Σ WELFARE_COVER − Σ UT_DEPOSIT(source=WELFARE)`
- `owes(m)`: contribution outstanding this cycle; levy outstanding; `Σ FINE − Σ FINE_PAYMENT`;
  `Σ WELFARE_COVER − Σ COVER_REPAYMENT`
- `utBookValue = Σ UT_DEPOSIT − Σ UT_WITHDRAWAL`; `utValue = latest UT_VALUATION`

## Proposal / Vote
`Proposal: groupId, kind (RULE_CHANGE|WELFARE_OUT|WELFARE_COVER|INVESTED_PERCENT|ROLE_CHANGE),
payload (json), status (OPEN|PASSED|REJECTED), result? (why a passed vote could not apply),
createdBy, createdAt, closesAt (+7 days), eligibleUserIds + eligibleCount (ACTIVE + EXITING,
frozen at creation), yesCount, noCount (recounted from Vote rows on every vote), decidedAt?`.
`Vote: id {proposalId}#{userId}, proposalId, userId, yes` — once, unchangeable.
OPEN → PASSED when `yes > eligible/2`; → REJECTED when unreachable or at `closesAt`.

## WithdrawalRequest / Approval
`WithdrawalRequest: groupId, amount, reason, status (PENDING|APPROVED|EXECUTED), requestedBy`.
`Approval: id {requestId}#{signatoryUserId}, groupId, requestId, signatoryUserId` — distinct
current SIGNATORY members; APPROVED when count ≥ `signatoriesRequired`. The UT_WITHDRAWAL entry
carries the request id as `refId` and must equal its amount; the request becomes EXECUTED.

## Gates
- UT_* entries: `rotationsCompleted ≥ 1` and 1+ treasurer + `signatoriesRequired` signatories.
- INVESTED_PERCENT proposal: `now − startedAt ≥ 12 months`.
- Payments and entries: caller is TREASURER; FINE and fine reversals also by `system`.
- Approvals: SIGNATORY. Votes: eligible ACTIVE/EXITING member.
- Roles: free before cycle 1; afterwards only via passed ROLE_CHANGE; never 0 or 3+ treasurers.
- Group size 2–30 on invite accept.

## Automatic fines (FR-007, research R13)
At `deadline` (scheduler, ≤ 15 min later), if `lateFine > 0`: one FINE per member with
`paidThisCycle < contributionAmount`. If a payment later syncs with `recordedAt ≤ deadline` and
makes that member fully paid for the cycle, the fine is auto-reversed ("paid before deadline,
synced late").

## Client-only (IndexedDB)
- **Outbox item**: see contracts/outbox.md.
- **Query cache**: TanStack Query's persisted cache (register per group, my groups) for offline reading.
