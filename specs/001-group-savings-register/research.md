# Research: Group Savings Register

## R1. Multi-tenant authorization (members see only their group)

- **Decision**: One Cognito user-pool group per savings group, named by the `SavingsGroup.id`.
  Models carry `groupId` and use `allow.groupDefinedIn('groupId').to(['read'])`. The
  `recordEntry` Lambda adds users to the Cognito group (`AdminAddUserToGroup`) on join.
- **Rationale**: Authorization enforced by AppSync itself, zero custom resolvers for reads.
- **Alternatives**: Owner-based auth with `allow.ownersDefinedIn('memberIds')` (array of owners)
  — works too, but array grows per row and must be copied to every entry. Custom Lambda
  authorizer — more code.
- **Live updates (verify at T007)**: real-time subscriptions may not be delivered for models
  using dynamic group authorization. If `observeQuery` does not deliver updates in the sandbox,
  the client refetches every 30 s while the page is visible (still meets SC-003's 1 minute).
  Record the outcome here.
- **Invites**: the `Invite` model is also readable by the invitee through owner auth on the
  `email` token claim (`allow.ownerDefinedIn('email').identityClaim('email')` — verify syntax).
- **Ceiling**: Cognito quota of 10,000 groups per user pool, and the user must refresh tokens
  after joining (`fetchAuthSession({ forceRefresh: true })`). Upgrade path past ~10k groups:
  switch to `ownersDefinedIn` or a Lambda authorizer.

## R2. Append-only ledger and server-side rules

- **Decision**: Clients never get `create/update/delete` on `LedgerEntry`, `Vote`, `Approval`,
  `ConstitutionVersion`. All writes go through custom mutations backed by one function
  (`a.handler.function(recordEntry)`), and the function is granted access with
  `allow.resource(recordEntry)` on the schema.
- **Rationale**: Principles II and IV; one place to test.
- **Alternatives**: Per-operation Lambdas — more files, same logic. JS resolvers — harder to
  unit-test.

## R3. Sign-in

- **Decision**: Email one-time code only in v1 (clarified 2026-12-19), via Cognito passwordless
  `defineAuth` options. Verify the exact option names against current Amplify Gen 2 docs.
- **Rationale**: No passwords to forget; no SMS cost/sender registration for v1.
- **Later**: phone + SMS OTP through a Cognito custom SMS sender Lambda using a Ugandan gateway
  (e.g. Africa's Talking).

## R4. Duplicate / concurrent writes and transaction-ID uniqueness

- **Decision**: The client generates the `LedgerEntry.id` (UUID) up front, so a retry re-sends the
  same id and the create fails as "already exists" → handler returns the existing entry.
  Transaction-ID uniqueness is per payment: a `TxnRef` record with deterministic
  `id = groupId#method#transactionId` holding `paymentId`; the handler creates `TxnRef` first, then
  the payment's parts (which all share that transaction ID — so contribution + levy in one MoMo
  transfer is not a duplicate). If `TxnRef` exists for a different `paymentId` whose parts exist
  and are not reversed → `DUPLICATE_TXN`; an orphan (parts never written) is taken over. Reversing
  a payment deletes its `TxnRef`.
  Cash has no transaction ID, so `recordPayment` returns POSSIBLE_DUPLICATE when the other
  treasurer recorded the same member/cycle/amount in cash within 10 minutes, unless
  `confirmDuplicate` is set.
- **Rationale**: Writes stay inside AppSync (so subscriptions fire for SC-003) while using the
  create-if-not-exists behaviour of generated create mutations. Handles double taps, two
  treasurers on 3G, and the same MoMo ID typed twice.
- **Alternative**: DynamoDB `TransactWriteItems` directly — atomic, but bypasses AppSync so
  members' live views would not update.

## R5. Scheduled jobs: fines, vote expiry, quarterly review (FR-007, FR-004a, FR-011)

- **Decision**: One scheduled function (`defineFunction({ schedule: 'every 15m' })`, check exact
  syntax in Gen 2 docs) running three idempotent jobs, all using `rules.ts`:
  1. **Fines**: for each OPEN cycle past its deadline with `finesAppliedAt` unset, record one FINE
     per short member with deterministic id `fine#{groupId}#{cycle}#{userId}` (a re-run cannot double
     fine), recordedBy `system`, then set `finesAppliedAt`.
  2. **Vote expiry**: OPEN proposals with `closesAt` ≤ now → REJECTED. (Early pass/fail is decided
     inside `vote` itself, not here.)
  3. **Quarterly review**: groups with unit-trust tracking and `lastReviewAt` > 90 days get
     `reviewDue = true`, shown as a banner.
- **Rationale**: 15 minutes is precise enough for weekly/fortnightly deadlines; deterministic
  ids make every job safe to repeat. Lambda cost is negligible at pilot scale.
- **Alternative**: EventBridge one-off schedules per cycle/proposal — exact timing, but many
  resources to create/clean up.

## R6. Export (FR-013)

- **Decision**: CSV generated in the browser from already-loaded entries; PDF via
  `window.print()` with a print stylesheet. No server code.

## R7. Hosting & environments

- **Decision**: Amplify Hosting connected to the Git repo; `main` = prod, feature branches
  get their own backends; developers use `npx ampx sandbox`.

## R8. Receipt photos

- **Decision**: Amplify Storage (S3), private bucket, keys `receipts/{groupId}/{entryId}.jpg`.
  Clients have no direct storage access; the record-entry function (given
  an IAM grant on `receipts/*` added in `amplify/backend.ts` — using storage `access` creates a
  storage↔data stack cycle) issues a short-lived
  presigned POST (`@aws-sdk/s3-presigned-post`, conditions: `content-length-range` 1–1,048,576,
  `Content-Type: image/jpeg`) for the treasurer — a presigned PUT cannot enforce a size limit —
  and presigned GETs for group members after checking membership.
  The key is set on the entry at creation, so a photo cannot be swapped later. The phone shrinks
  the photo first (canvas, max 1280 px, JPEG quality ~0.7, ≤ ~300 KB). No image library.
- **Rationale**: Gen 2 storage rules support static Cognito groups and per-user paths, not
  "members of the group named in the path", so per-group privacy goes through the function.
- **Alternative**: `allow.authenticated` read with unguessable keys — rejected: receipts show
  names and phone numbers.

## R9. Share to WhatsApp

- **Decision**: Build a plain-text summary in the user's language (`src/lib/share.ts`), then
  `navigator.share({ text })` where supported (Android Chrome's share sheet includes WhatsApp),
  else open `https://wa.me/?text=<encoded>`. Summary: group, cycle no., recipient, due date,
  paid ✅ / owes ❌ with amounts outstanding, pot, welfare balance. No transaction IDs or photos.
- **Rationale**: Zero cost, no WhatsApp Business API approval, works on any phone with WhatsApp.
- **Later**: automatic WhatsApp notifications via the Business API (paid, needs Meta approval).

## R10. English + Luganda

- **Decision**: Two flat JSON dictionaries (`src/i18n/en.json`, `src/i18n/lg.json`, language code
  `lg`) and a ~20-line `t(key, vars)` that falls back to English. Amplify UI sign-in screens get
  Luganda via `I18n.putVocabulariesForLanguage('lg', …)` + `I18n.setLanguage`. Preference is
  kept in localStorage before sign-in and in the Cognito standard `locale` attribute after, so it
  follows the user across devices. Numbers always formatted as `UGX 50,000` with
  `Intl.NumberFormat('en-UG')` (consistent in both languages); dates in `Africa/Kampala`.
  The sign-in code email carries both languages in one message (check whether Cognito lets you
  customise the passwordless OTP email; otherwise use a custom message trigger).
- **Rationale**: Two languages don't justify an i18n library. A test asserts `lg.json` has every
  key in `en.json`.
- **Risk**: translation quality — Luganda strings must be written/reviewed by a native speaker
  (spec assumption); money/vote terms need agreed wording (e.g. a short glossary in `lg.json`).

## R11. Offline recording (FR-022)

- **Decision**: Amplify Gen 2 has no built-in offline sync (DataStore was Gen 1), so:
  - **App shell**: `vite-plugin-pwa` precaches the built app so it opens with no network.
  - **Outbox**: every treasurer action (payment, entry, reverse, exit) goes into an IndexedDB outbox
    (`idb-keyval`) *first*, then the outbox flushes immediately if online. One code path for
    online and offline. Items: `{ id, groupId, op, args, photo?: Blob, recordedAt, status, error? }`.
  - **Flush**: FIFO per group, one item at a time (so contributions reach the server before the
    payout queued after them). Triggers: app start, `online` event, `visibilitychange` to
    visible, and every 30 s while items are pending and online. Photo items: get presigned URL →
    PUT → `recordEntry` with `receiptKey`; if the photo PUT fails 3 times, send the entry without
    the photo and mark it so the treasurer knows.
  - **Results**: success → remove from outbox. Network error → keep, retry. Business error
    (DUPLICATE_TXN, PAYOUT_BLOCKED, FORBIDDEN, …) → status REJECTED, stays visible with the
    translated reason until the treasurer dismisses it; later items in that group continue.
  - **Retry safety**: entry `id` is generated at enqueue time, so a resend after a lost response
    returns the existing entry (R4).
  - **Offline reading**: after every successful load, the group's register is saved as a snapshot
    in IndexedDB; offline, pages render from it with an "offline — last updated …" banner.
- **Limit**: sync happens while the app is open (or reopened). Background Sync after the browser
  is closed is not used: it would need auth tokens inside the service worker. SC-008 is measured
  from when the app is open with a connection.
- **Alternatives**: AppSync offline libraries / Gen 1 DataStore — not supported with Gen 2
  Data; TanStack Query persisted mutations — workable but heavier and less explicit about
  rejected items.

## R12. Signed in while offline

- **Decision**: Amplify Auth keeps tokens in local storage. Offline, if the access token has
  expired, the app does not show the sign-in screen: it uses the cached user (`getCurrentUser`
  result saved at last sign-in) to render the snapshot and accept outbox items. On reconnect the
  refresh token (default 30 days) renews the session before flushing; if it has expired, the
  user signs in again and the outbox is kept (it belongs to the device, keyed by user id).
- **Rationale**: A treasurer at a meeting with no signal must not be blocked by an expired
  1-hour token.

## R13. Device time on offline entries vs. automatic fines

- **Decision**: Outbox items carry the device's `recordedAt`; the server stores it plus its own
  `syncedAt`. Server rejects `recordedAt` in the future (> 5 min skew) or older than the cycle's
  start (CLOCK_INVALID). If a contribution synced after fines were applied has
  `recordedAt ≤ deadline` and makes the member fully paid, the server auto-reverses that
  member's fine with reason "paid before deadline, synced late". Both times are shown in the
  register so members can see what happened.
- **Rationale**: Without this, offline recording at the meeting would wrongly fine members who
  paid on time. Device time is trusted only within bounds and is always visible (auditable).
- **Alternative**: A grace period before fines — still wrong when sync takes longer than the
  grace period.

## R14. Voting (FR-004a)

- **Decision**: `vote` records the vote, then `rules.decide(yes, no, eligible)` → PASSED if
  `yes > eligible/2`, REJECTED if `yes + (eligible − yes − no) ≤ eligible/2` (cannot reach
  majority), else OPEN. `closesAt = createdAt + 7 days`; expiry handled by the scheduler (R5).
  `eligible` is frozen at proposal creation (ACTIVE + EXITING) so joins/exits mid-vote don't
  move the goalposts. Votes are online-only (not queued) because the result must be immediate.

## R15. Payments split into ledger parts (FR-017, FR-007, FR-012)

- **Decision**: One `recordPayment` per pay-in; the server allocates in order: current-cycle
  contribution → levy → unpaid fines (oldest first) → unpaid welfare cover; remainder rejected
  (OVERPAYMENT, nothing saved). With an invested percentage, the contribution part is split into
  CONTRIBUTION (pot) + UT_DEPOSIT (`source = CONTRIBUTION`) using the cumulative rule
  `investedTarget = floor(paidThisCycle × pct / 100)`; this part's invested amount =
  `investedTarget − investedSoFar`, so partial payments never drift by rounding.
- **Rationale**: Matches how members pay (one MoMo transfer covers everything); fines become
  charges (FINE) and only paid fines (FINE_PAYMENT) reach the welfare fund; payout target no
  longer conflicts with the invested split, because the payout rule is "every member fully paid"
  and the payout amount is whatever the pot holds.
- **Alternative**: Treasurer allocates each payment manually — slower (SC-001) and error-prone.

## R16. Invites

- **Decision**: `Invite` record with optional email and a random single-use token. Email invites
  show in the app once that person signs in with that email; link invites (`/join/{id}?t=…`) are
  shared by the treasurer on WhatsApp. 14-day expiry (scheduler marks EXPIRED). No invite email
  in v1 (would need Amazon SES production access).

## R17. Pilot list (FR-002b)

- **Decision**: Amplify secret `PILOT_CREATORS` (comma-separated emails) read by `recordEntry`;
  `createGroup` returns NOT_PILOT for anyone else. Set it with `npx ampx sandbox secret set PILOT_CREATORS`
  in a sandbox and in the Amplify console (Secrets) for deployed branches; no app rebuild needed.
