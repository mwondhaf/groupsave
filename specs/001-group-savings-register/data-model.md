# Data Model: Group Savings Register

All amounts are integer UGX. Timestamps ISO-8601 UTC (shown in Africa/Kampala). Every group model
has `groupId` and is readable only by members of that group (Cognito group = `groupId`). Only the
`recordEntry` function (user actions) and the `scheduler` function (fines, fine reversals,
vote expiry, review flags) write.

## SavingsGroup
| Field | Type | Rules |
|---|---|---|
| id | ID | also the Cognito group name |
| name | string | required |
| phase | FOUNDATION / SAFETY_NET / CONTROLLED_GROWTH | derived by gates, stored for display |
| startedAt | datetime | 12-month gate |
| constitutionVersion | int | current version |
| rotationsCompleted | int | ≥1 unlocks SAFETY_NET |
| lastReviewAt | datetime? | set by the first unit-trust deposit, then by every UT_VALUATION |
| reviewDue | bool | set by scheduler when > 90 days |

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
| id | ID | |
| groupId | ID | |
| email | string? | set → only a user signed in with this email can accept; readable by that user (owner auth on `email` claim) |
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

## TxnRef (function-only uniqueness marker)
`id = "{groupId}#{paymentMethod}#{transactionId}"`, `groupId`, `paymentId`. Created before the payment's
entries; deleted when that payment is reversed. Gen 2 requires model-level auth, so it is
readable by the group (it holds nothing the ledger doesn't already show); only the function writes.

## Language
No `UserProfile` model: the language is the Cognito `locale` attribute (and `localStorage`
before sign-in); the display name lives on each `Membership`.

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
- **Snapshot**: last loaded register per group + `loadedAt` for offline reading.
