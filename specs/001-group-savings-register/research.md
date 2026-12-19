# Research: Group Savings Register

Platform: TanStack Start on Cloudflare Workers (constitution v2.0.0). Sources:
[Cloudflare — TanStack Start](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/),
[Resend send email API](https://resend.com/docs/api-reference/emails/send-email),
[Better Auth email OTP](https://better-auth.com/docs/plugins/email-otp),
[TanStack Start SPA mode](https://tanstack.com/start/latest/docs/framework/react/guide/spa-mode).

## R1. Multi-tenant authorization (members see only their group)

- **Decision**: A `membership(group_id, user_id, role, status)` table. Every server function
  starts with the Better Auth session → the caller's membership row in that group → optional
  role check (writes also require a status other than EXITED) → else `FORBIDDEN`. Reading the
  register needs only a membership row, so members who left keep read access to their history. Every query then filters on that `group_id`.
- **Rationale**: One check in one place; D1 has no row-level security, so the server function is
  the boundary (constitution IV). No token refresh after joining — membership is read per request.
- **Live updates**: TanStack Query refetches the register every 30 s while the page is visible
  (SC-003 allows 1 minute). Websockets/Durable Objects not needed at pilot scale.
- **Alternatives**: D1 database per group — isolation, but migrations × groups. Durable Object
  per group — strong consistency, more moving parts than needed.

## R2. Append-only ledger and server-side rules

- **Decision**: Clients never touch D1. All writes are actions in `src/server/actions.server.ts` (behind the `rpc` server function)
  that call the pure `rules.ts`, then write with one `DB.batch([...])` (atomic). The code has no
  UPDATE/DELETE on `ledger_entry`; a test greps the server folder to keep it that way.
- **Rationale**: Principles II and IV; one place to test.

## R3. Sign-in

- **Decision**: Better Auth with the `emailOTP` plugin: `sendVerificationOtp({ email, type:
  'sign-in' })` then `signIn.emailOtp({ email, otp })`. Unknown emails are registered
  automatically, so invitees never hit a "sign up first" dead end (the problem seen with Cognito).
  Codes: 6 digits, 5 minutes, 3 attempts (plugin defaults). The plugin's `sendVerificationOTP`
  POSTs to `https://api.resend.com/emails` with `Authorization: Bearer ${RESEND_API_KEY}` and
  `{ from, to, subject, text }` (plain `fetch`, no SDK) and is not awaited
  (`ctx.waitUntil`) to avoid timing attacks. Database: the D1 binding passed to Better Auth
  (native D1 support; if the installed version lacks it, the `kysely-d1` dialect). Auth tables
  are generated with the Better Auth CLI and committed as `migrations/0001_auth.sql`.
  Session: cookie, 30-day expiry, refreshed on use (R12).
- **Prerequisite (operations)**: a Resend API key and a domain verified in Resend for `from`.
  Without a verified domain Resend only delivers to the account owner's own address (fine for
  development). Without `RESEND_API_KEY` (local dev) the code is logged to the console instead.
- **Alternatives**: Cloudflare Email Service binding — same platform, but arbitrary recipients
  need Workers Paid plus domain onboarding (owner chose Resend, 2026-12-19). Hand-rolled OTP +
  session table — fewer deps, but security-critical code.
- **Later**: phone + SMS OTP through a Ugandan gateway (e.g. Africa's Talking).

## R4. Duplicate / concurrent writes and transaction-ID uniqueness

- **Decision**:
  - **Retry safety**: the client generates entry/payment ids (UUID) at enqueue time. `ledger_entry.id`
    is the PRIMARY KEY, so a resend fails the insert; the handler then returns the existing result.
  - **Transaction IDs**: `UNIQUE (group_id, payment_method, transaction_id)` on a `txn_ref` table
    (one row per payment; parts of one payment share the id, so contribution + levy in one MoMo
    transfer is not a duplicate). Reversing a payment deletes its `txn_ref` row in the same batch
    (the ledger itself is untouched). Constraint failure → `DUPLICATE_TXN`.
  - **Cash**: `POSSIBLE_DUPLICATE` when the other treasurer recorded the same member/cycle/amount
    in cash within 10 minutes, unless `confirmDuplicate`.
  - **Concurrent writers (write guard)**: a server function reads the group's `write_seq`,
    computes with `rules.ts`, and its batch starts with
    `INSERT INTO group_write(group_id, seq) VALUES (?, write_seq + 1)` (PRIMARY KEY
    `(group_id, seq)`) plus `UPDATE savings_group SET write_seq = ?`. If another writer committed
    first, the insert violates the key, D1 rolls the whole batch back, and the function re-reads
    and retries (max 3, then `BUSY`). Two treasurers can never allocate the same outstanding
    amount twice.
- **Rationale**: Uses SQLite constraints instead of locks; `batch()` is a transaction.
- **Ceiling**: one write at a time per group, which is fine for one group's register. If a group ever needs
  more throughput, move its writes into a Durable Object.

## R5. Scheduled jobs: fines, vote expiry, invite expiry, quarterly review (FR-007, FR-004a, FR-011)

- **Decision**: `src/server.ts` exports `{ fetch, scheduled }`; `wrangler.jsonc` has
  `"triggers": { "crons": ["*/15 * * * *"] }`. `scheduled` calls `runJobs(env, now)` in
  `src/server/jobs.server.ts`, all idempotent, all using `rules.ts`:
  1. **Fines**: OPEN cycles past deadline with `fines_applied_at IS NULL` and `late_fine > 0` →
     one FINE per short member, id `fine#{groupId}#{cycle}#{userId}` (primary key ⇒ a re-run cannot
     double fine), `recorded_by = 'system'`, then set `fines_applied_at` — one batch per cycle,
     through the write guard.
  2. **Vote expiry**: OPEN proposals with `closes_at ≤ now` → REJECTED.
  3. **Invite expiry**: PENDING invites with `expires_at ≤ now` → EXPIRED.
  4. **Quarterly review**: unit trust active and `last_review_at` > 90 days → `review_due = 1`.
- **Local test**: `curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=*/15+*+*+*+*"`.

## R6. Export (FR-013)

- **Decision**: CSV generated in the browser from already-loaded entries; PDF via
  `window.print()` with a print stylesheet. No server code.

## R7. Hosting & environments

- **Decision**: `wrangler deploy` from the repo (or Workers Builds connected to GitHub: `main` =
  production, other branches = preview URLs). Local dev: `npm run dev` (Vite + Cloudflare plugin,
  local D1/R2 under `.wrangler/`). Migrations: `wrangler d1 migrations apply groupsave --local`
  / `--remote`. Secrets: `wrangler secret put PILOT_CREATORS`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`.

## R8. Receipt photos

- **Decision**: R2 bucket bound as `RECEIPTS`, keys `receipts/{groupId}/{paymentOrEntryId}.jpg`.
  Upload: `PUT /api/receipts/:id?groupId=` — server route checks session + TREASURER, refuses
  `Content-Length` > 1,048,576 or non-`image/jpeg`, refuses if the key exists (a photo can't be
  swapped), then `RECEIPTS.put`. View: `GET /api/receipts/:id?groupId=` — checks membership,
  streams the object with `Cache-Control: private`. The phone shrinks photos first (canvas, max
  1280 px, JPEG ~0.7, ≤ ~300 KB).
- **Rationale**: Bindings make presigned URLs unnecessary; the Worker is the only path to R2.

## R9. Share to WhatsApp

- **Decision**: Build a plain-text summary in the user's language (`src/lib/share.ts`), then
  `navigator.share({ text })` where supported (Android Chrome's share sheet includes WhatsApp),
  else open `https://wa.me/?text=<encoded>`. Summary: group, cycle no., recipient, due date,
  paid ✅ / owes ❌ with amounts outstanding, pot, welfare balance. No transaction IDs or photos.
- **Rationale**: Zero cost, no WhatsApp Business API approval, works on any phone with WhatsApp.
- **Later**: automatic WhatsApp notifications via the Business API (paid, needs Meta approval).

## R10. English + Luganda

- **Decision**: Two flat JSON dictionaries (`src/i18n/en.json`, `src/i18n/lg.json`, language code
  `lg`) and a ~20-line `t(key, vars)` that falls back to English. The sign-in screen is our own
  form, so it uses the same `t()`. Preference is kept in localStorage before sign-in and in a
  `locale` column on the Better Auth `user` table after (`additionalFields`), so it follows the
  user across devices. Numbers always formatted as `UGX 50,000` with
  `Intl.NumberFormat('en-UG')` (consistent in both languages); dates in `Africa/Kampala`.
  The sign-in code email carries both languages in one message (we write the email in `sendVerificationOTP`, so this is plain text formatting).
- **Rationale**: Two languages don't justify an i18n library. A test asserts `lg.json` has every
  key in `en.json`.
- **Risk**: translation quality — Luganda strings must be written/reviewed by a native speaker
  (spec assumption); money/vote terms need agreed wording (e.g. a short glossary in `lg.json`).

## R11. Offline recording (FR-022)

- **Decision**:
  - **Rendering**: TanStack Start SPA mode (`tanstackStart({ spa: { enabled: true } })`, router
    `defaultSsr: false`): the Worker serves one prerendered shell for every page path, the app
    renders in the browser, and server functions remain normal POSTs. So a cached shell is enough
    to open any page offline.
  - **App shell**: hand-written `public/sw.js` (~40 lines): navigations → network-first, falling
    back to the cached shell; `/assets/*` (hashed, immutable) → cache-first, cached at runtime as
    they load; `/_serverFn/*` and `/api/*` → never cached. No build-time precache list is needed,
    so no PWA plugin (compatibility with Start's build is unverified).
  - **Outbox** (unchanged, contracts/outbox.md): every treasurer action goes into IndexedDB first,
    then flushes FIFO per group; business errors → REJECTED with reason; ids generated at
    enqueue for retry safety.
  - **Offline reading**: TanStack Query cache persisted to IndexedDB (`groupsave.cache`, 1 week).
- **Limit**: sync happens while the app is open. Background Sync is not used (it would need the
  session inside the service worker). SC-008 is measured from when the app is open with a connection.

## R12. Signed in while offline

- **Decision**: On sign-in the client stores `{ userId, email }` in localStorage. Offline, the
  app trusts that cached user to render cached data and accept outbox items; nothing is sent.
  On reconnect the outbox flush calls the server; a 401 means the 30-day session expired → show
  the sign-in screen, keep the outbox (keyed by user id), resume after sign-in as the same user.
- **Rationale**: A treasurer at a meeting with no signal must not be blocked by sign-in.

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

- **Decision**: `invite` row with optional email and a random single-use token. Email invites
  show on the invitee's home screen once they sign in with that email; link invites
  (`/join/{id}?t=…`) are shared by the treasurer on WhatsApp. 14-day expiry (cron marks EXPIRED).
  Because email-OTP sign-in auto-registers, an invitee just enters their email — no separate
  sign-up step. Sending the invite itself by email is possible later through Resend; v1 shares
  links.

## R17. Pilot list (FR-002b)

- **Decision**: Worker secret `PILOT_CREATORS` (comma-separated emails), read as
  `env.PILOT_CREATORS` in `createGroup`; anyone else gets NOT_PILOT. Set with
  `wrangler secret put PILOT_CREATORS` (and `.dev.vars` locally). No rebuild needed.

## R18. Data access

- **Decision**: Plain SQL with D1 prepared statements; a short `db.server.ts` (`one<T>`, `all<T>`,
  `guardedBatch`) and hand-written row types next to `rules.ts` types. Columns snake_case,
  mapped to the camelCase shapes the UI already uses in one `toRow` per table.
- **Rationale**: ~12 tables and simple queries; an ORM adds a dependency and a second schema
  language. Migrations are plain `.sql` files applied by Wrangler.
- **Alternative**: Drizzle — typed queries and generated migrations; worth it if the schema
  churns or queries grow complex.

## R19. Migration from the AWS build

- **Decision**: No data migration: the Amplify sandbox holds test data only. Reuse unchanged:
  `rules.ts` (+51 tests), `src/offline/outbox.ts`, `src/lib/*`, `src/i18n/*`, page components
  (swap `useCall`/`useRegister` internals from Amplify client to server functions — same
  signatures). Remove `amplify/`, `amplify_outputs.json`, `aws-amplify`, `@aws-amplify/*`,
  `amplify.yml`. Tear down the Amplify sandbox and Hosting app after the Worker is live
  (owner's decision).
