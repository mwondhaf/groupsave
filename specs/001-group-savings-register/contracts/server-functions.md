# Contract: server functions and routes

All in `src/server/actions.server.ts`, reached through one TanStack Start server function,
`rpc` (`src/server/rpc.functions.ts`, `createServerFn({ method: 'POST' })`), called as
`rpc({ data: { name, args } })`: one endpoint, one session check, one error mapping, and the
client (`src/api.ts`) stays typed per action via `typeof actions`. Each action validates its own
args; each starts with the session check (`UNAUTHENTICATED` → client shows sign-in)
and `requireMember(groupId, roles?)` (research R1). Errors are thrown as `{ code }` and shown via
`t('error.<CODE>')`; any other failure is logged and shown as `error.UNKNOWN`. Writes that touch a
group go through the write guard (research R4) and may fail with `BUSY` after 3 retries
(transient: the outbox retries it).

**Reads**

| Function | Args | Who | Returns |
|---|---|---|---|
| `getMyGroups` | — | signed-in user | groups I belong to (with my role) + PENDING invites for my email |
| `getRegister` | groupId | member | group, constitution versions, memberships, cycles, ledger, invites (treasurer only), proposals, votes, withdrawal requests, approvals — polled every 30 s |

**Writes**

| Function | Args | Who | Errors |
|---|---|---|---|
| `createGroup` | name, constitution fields | signed-in user on pilot list (becomes TREASURER) | NOT_PILOT, VALIDATION |
| `inviteMember` | groupId, role, email? | TREASURER | FORBIDDEN, ROLE_CONFLICT, TREASURER_LIMIT, GROUP_FULL → returns `{ id, link }` |
| `acceptInvite` | inviteId, token | signed-in user (must match `email` if set) | NOT_FOUND, INVITE_EXPIRED, INVITE_USED, WRONG_EMAIL, GROUP_FULL, ROLE_CONFLICT, TREASURER_LIMIT |
| `assignRole` | groupId, userId, role, refId? | TREASURER before cycle 1; afterwards passed ROLE_CHANGE `refId` | FORBIDDEN, ROLE_CONFLICT, TREASURER_LIMIT, NOT_APPROVED |
| `drawPayoutOrder` | groupId | TREASURER, before cycle 1 | LOCKED |
| `recordPayment` | id (paymentId), groupId, userId, amount, paymentMethod, transactionId?, receiptKey?, recordedAt, confirmDuplicate? | TREASURER | FORBIDDEN, OVERPAYMENT, TXN_REQUIRED, DUPLICATE_TXN, POSSIBLE_DUPLICATE (cash, other treasurer, same member/cycle/amount ≤ 10 min, unless `confirmDuplicate`), CLOCK_INVALID → returns created parts |
| `recordEntry` | id, groupId, type (PAYOUT, REFUND, WELFARE_OUT, WELFARE_COVER, UT_DEPOSIT, UT_WITHDRAWAL, UT_VALUATION), amount, recordedAt, userId?, cycleNumber?, paymentMethod?, transactionId?, receiptKey?, source?, refId? | TREASURER | FORBIDDEN, LOCKED, NOT_APPROVED, PAYOUT_BLOCKED, TXN_REQUIRED, DUPLICATE_TXN, CLOCK_INVALID |
| `reverseEntry` | id, targetId (entry id or paymentId), reason, recordedAt | TREASURER | FORBIDDEN, ALREADY_REVERSED, CLOCK_INVALID |
| `exitMember` | id, groupId, userId, recordedAt | TREASURER | FORBIDDEN |
| `propose` | groupId, kind, payload | eligible member | LOCKED (invested % < 12 months) |
| `vote` | proposalId, yes | member eligible at creation, once | ALREADY_VOTED, CLOSED, NOT_ELIGIBLE → proposal with updated status |
| `requestWithdrawal` | groupId, amount, reason | TREASURER | LOCKED, VALIDATION (more than the last statement value) |
| `approveWithdrawal` | requestId | SIGNATORY, distinct | FORBIDDEN, ALREADY_APPROVED, CLOSED |
| `setInvestPayout` | groupId, investPayout | the member themself | LOCKED (group < 12 months) |

**Payment split** (`recordPayment`): parts created in order contribution (→ CONTRIBUTION + UT_DEPOSIT
share if `investedPercent > 0`) → LEVY → FINE_PAYMENT (oldest fine first) → COVER_REPAYMENT;
remainder → OVERPAYMENT (nothing saved). Part ids `{paymentId}#n`. TxnRef is created first
(research R4). If the payment has `recordedAt ≤ deadline` and makes an already-fined member fully
paid, a system REVERSAL of that fine is added.

**Receipt routes** (`src/routes/api.receipts.$id.ts`, research R8):

| Route | Who | Behaviour |
|---|---|---|
| `PUT /api/receipts/:id?groupId=` body = JPEG | TREASURER | 413 if > 1 MB, 415 if not `image/jpeg`, 409 if the key exists → 201 `{ key }` |
| `GET /api/receipts/:id?groupId=` | member | 404 / 403 / the image, `Cache-Control: private, max-age=300` |

Flow: resize on phone → PUT → `recordPayment`/`recordEntry` with `receiptKey` (must equal
`receipts/{groupId}/{id}.jpg` and exist in R2). Upload failure → saved without photo.

**Auth route**: `src/routes/api.auth.$.ts` passes GET/POST to Better Auth (`/api/auth/*`), used
by the client's `sendVerificationOtp` and `signIn.emailOtp`.

**Rotation end**: recording the last PAYOUT of a rotation increments `rotationsCompleted`, sets
EXITING members to EXITED and leaves "refund due" for pre-payout exits until a REFUND is recorded.

**Retries**: `recordPayment`, `recordEntry`, `reverseEntry`, `exitMember` return the existing result
when called again with the same `id`. Votes, proposals, invites and withdrawals are online-only.

**Vote side effects** on PASS: RULE_CHANGE / INVESTED_PERCENT → new `ConstitutionVersion` with
`effectiveFromCycle` = next cycle, adopted when that cycle opens (immediately before cycle 1);
WELFARE_OUT / WELFARE_COVER → unlock one `recordEntry` with `refId` = proposal id (amount ≤ the
voted amount and ≤ the welfare balance; a cover also ≤ the member's shortfall); ROLE_CHANGE →
applied at once if role rules still hold, else the proposal keeps `result` = the error code.

**Unit trust**: UT_DEPOSIT here is always `source = WELFARE` (≤ welfare balance); contribution and
payout deposits come from `recordPayment` and from a PAYOUT whose recipient has `investPayout`.
UT_VALUATION (amount ≥ 0, no method) resets the quarterly review. UT_WITHDRAWAL needs `refId` = an
APPROVED WithdrawalRequest. WELFARE_COVER and UT_VALUATION take no payment method.

**Also**: `setLocale(locale)` (signed-in user, own row). **Client-only**: WhatsApp share, CSV export.

## Cron jobs (no client API)

`scheduled` handler in `src/server.ts` → `runJobs(env, now)`, Cron `*/15 * * * *`, idempotent:

| Job | Selects | Writes |
|---|---|---|
| Fines | OPEN cycles with `deadline ≤ now`, no `finesAppliedAt`, `lateFine > 0` | FINE `fine#{groupId}#{cycle}#{userId}` per short member; `finesAppliedAt` |
| Vote expiry | OPEN proposals with `closesAt ≤ now` | REJECTED |
| Invite expiry | PENDING invites with `expiresAt ≤ now` | EXPIRED |
| Quarterly review | UT active and `lastReviewAt` > 90 days | `reviewDue = true` |
