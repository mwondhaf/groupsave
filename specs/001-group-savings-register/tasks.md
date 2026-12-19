# Tasks: Group Savings Register (Cloudflare re-plan)

**Input**: Design documents from `/specs/001-group-savings-register/` (plan.md, research.md,
data-model.md, contracts/server-functions.md, contracts/outbox.md, quickstart.md)

**Context**: Migration from the AWS Amplify build (constitution v2.0.0). The previous tasks.md
(Amplify, T001–T051) is in git history. Reused as-is unless a task says otherwise:
`amplify/functions/record-entry/rules.ts` + `tests/rules.test.ts` (51 tests), `src/offline/outbox.ts`
+ `tests/outbox.test.ts`, `src/i18n/*`, `src/lib/share.ts`, `src/lib/resizeImage.ts`, and the page
components in `src/pages/*` (they call `useRegister` / `useMyGroups` / `useCall` / `queueWrite` from
`src/api.ts`; keep those signatures so pages barely change). The old Lambda
`amplify/functions/record-entry/handler.ts` is the reference implementation for every server
function below: port its logic to SQL, keep its error codes.

**Tests**: rules/outbox/share/i18n tests already exist and must stay green. New tests only where
the plan asks: D1 constraint behaviour (`tests/db.test.ts`).

**Format**: `[ID] [P?] [Story] Description` — [P] = different files, no dependency on unfinished tasks.

## Phase 1: Setup

- [X] T001 Add TanStack Start + Cloudflare to `package.json`: install `@tanstack/react-start`, `@cloudflare/vite-plugin`, `wrangler`, `better-auth`, dev `@cloudflare/vitest-pool-workers`; remove `aws-amplify`, `@aws-amplify/ui-react`, `@aws-amplify/backend`, `@aws-amplify/backend-cli`, `aws-cdk-lib`, `constructs`, `@aws-sdk/*`, `vite-plugin-pwa`; scripts `dev: vite dev`, `build: vite build`, `deploy: vite build && wrangler deploy`, `cf-typegen: wrangler types`, `db:migrate: wrangler d1 migrations apply groupsave --local`
- [X] T002 Replace `vite.config.ts` with plugins `[cloudflare({ viteEnvironment: { name: 'ssr' } }), tanstackStart({ spa: { enabled: true } }), react()]` (research R11); remove the PWA plugin config
- [X] T003 Create `wrangler.jsonc`: name `groupsave`, `main: "src/server.ts"`, `compatibility_date` today, `compatibility_flags: ["nodejs_compat"]`, `d1_databases: [{ binding: "DB", database_name: "groupsave", database_id: "<from wrangler d1 create>", migrations_dir: "migrations" }]`, `r2_buckets: [{ binding: "RECEIPTS", bucket_name: "groupsave-receipts" }]`, `triggers: { crons: ["*/15 * * * *"] }`, `vars: { EMAIL_FROM: "GroupSave <codes@<your-domain>>" }`, `observability: { enabled: true }`, `upload_source_maps: true`; run `npm run cf-typegen` → `worker-configuration.d.ts`
- [X] T004 [P] Create `.dev.vars.example` (`BETTER_AUTH_SECRET=`, `PILOT_CREATORS=you@example.com`, `RESEND_API_KEY=` — empty locally means codes are logged) and add `.dev.vars`, `.wrangler/` to `.gitignore`; remove the Amplify block from `.gitignore`
- [X] T005 [P] Move `amplify/functions/record-entry/rules.ts` to `src/server/rules.ts` (no code changes); update the import in `tests/rules.test.ts`; `npx vitest run tests/rules.test.ts` must still pass 51 tests
- [X] T006 [P] Create `public/manifest.webmanifest` (name GroupSave, start_url `/`, display standalone, theme colour from `src/index.css`) and `public/sw.js` per research R11: install → cache `/`; fetch: navigation → network-first, fallback cached `/`; `/assets/*` → cache-first with runtime put; never cache `/_serverFn/*`, `/api/*`; activate → delete old caches named `groupsave-*`

## Phase 2: Foundational (blocks all stories)

- [X] T007 Generate Better Auth tables: write `src/server/auth.ts` with `betterAuth({ database: env.DB, secret: env.BETTER_AUTH_SECRET, session: { expiresIn: 30 days, updateAge: 1 day }, user: { additionalFields: { locale: { type: 'string', required: false } } }, plugins: [emailOTP({ sendVerificationOTP }), reactStartCookies()] })` where `sendVerificationOTP` POSTs to `https://api.resend.com/emails` (`Authorization: Bearer env.RESEND_API_KEY`, body `{ from: env.EMAIL_FROM, to: email, subject: 'Your GroupSave code', text }`) without awaiting (use `waitUntil` from `cloudflare:workers`); with no `RESEND_API_KEY` it `console.log`s the code; if the installed Better Auth version rejects a raw D1 binding, use the `kysely-d1` dialect instead (research R3); then run the Better Auth CLI to generate SQL and save it as `migrations/0001_auth.sql`
- [X] T008 Write `migrations/0002_register.sql` from data-model.md: tables `savings_group` (incl. `write_seq INTEGER NOT NULL DEFAULT 0`, `review_due`, `last_review_at`, `rotations_completed`, `started_at`, `phase`, `constitution_version`), `constitution_version` PK (group_id, version), `membership` PK (group_id, user_id), `invite`, `cycle` PK (group_id, number), `ledger_entry` (all columns from data-model, `amount INTEGER NOT NULL CHECK (amount >= 0)`, PK id), `txn_ref` UNIQUE (group_id, payment_method, transaction_id), `group_write` PK (group_id, seq), `proposal` (payload TEXT JSON, eligible_user_ids TEXT JSON), `vote` PK (proposal_id, user_id), `withdrawal_request`, `approval` PK (request_id, signatory_user_id); indexes on every `group_id`, `ledger_entry(group_id, cycle_number)`, `invite(email)`; apply with `npm run db:migrate`
- [X] T009 Create `src/server/db.ts`: `one<T>(sql, ...args)`, `all<T>(sql, ...args)` over `env.DB` (import `env` from `cloudflare:workers`), snake_case↔camelCase row mapping, and `guardedWrite(groupId, build: (seq) => D1PreparedStatement[])` that reads `write_seq`, prepends `INSERT INTO group_write(group_id, seq)` + `UPDATE savings_group SET write_seq`, runs `DB.batch`, and on a `UNIQUE`/`PRIMARY KEY` failure of `group_write` retries up to 3 times (re-running the caller's compute step) before throwing `{ code: 'BUSY' }` (research R4); helper `isConstraint(err, table)` for mapping other constraint errors
- [X] T010 Create `src/server/session.ts`: `requireUser()` (Better Auth `getSession` from request headers via `getRequestHeaders()` → throw `{ code: 'UNAUTHENTICATED' }`), `requireMember(groupId, roles?)` (membership with status ACTIVE/EXITING/WAITING else `FORBIDDEN`, role check else `FORBIDDEN`), and `AppError` type `{ code }` thrown so the client receives the code
- [X] T011 Create `src/server.ts` Worker entry: `import handler from '@tanstack/react-start/server-entry'`; `export default { fetch: handler.fetch, scheduled: (e, env, ctx) => ctx.waitUntil(runJobs(new Date(e.scheduledTime))) } satisfies ExportedHandler<Env>` with `runJobs` stubbed in `src/server/jobs.ts`
- [X] T012 Create `src/routes/api.auth.$.ts`: server route passing GET and POST to `auth.handler(request)`
- [X] T013 Create `src/router.tsx` (`createRouter({ routeTree, defaultSsr: false, context: { queryClient } })`) and `src/routes/__root.tsx`: HTML shell, registers `/sw.js`, `PersistQueryClientProvider` (reuse `queryClient`, `persister`, `persistOptions` from `src/api.ts`, bump `buster` to `'cf-v1'`), language switch and online dot (from `src/App.tsx`), and a sign-in gate: email form → `authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' })` → code form → `authClient.signIn.emailOtp(...)`; after sign-in store `{ userId, email }` in localStorage (research R12); when offline with a cached user, render the app without the gate
- [X] T014 Create `src/authClient.ts`: `createAuthClient({ plugins: [emailOTPClient()] })`; sign out = `authClient.signOut()` then `clearCache()` and clear the cached user
- [X] T015 Rewrite the transport in `src/api.ts`: remove `generateClient`/`getCurrentUser`; `call(op, args)` invokes the matching server function from `src/server/actions.ts` and rethrows `{ code }` as `ApiError`; `currentUserId()` reads the cached user; `uploadPhoto(groupId, id, blob)` → `fetch('/api/receipts/' + id + '?groupId=' + groupId, { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/jpeg' } })` (201 or 409 → return key `receipts/{groupId}/{id}.jpg`); `receiptUrl(groupId, key)` → `/api/receipts/{id}?groupId=`; `loadRegister(groupId)` → `getRegister`; `loadMyGroups()` → `getMyGroups`; keep `useRegister`, `useMyGroups`, `useCall`, `queueWrite`, `errorText`, types; delete `src/main.tsx` and `src/App.tsx` once `__root.tsx` covers them; wire `configureOutbox` in `__root.tsx` exactly as `main.tsx` did
- [X] T016 [P] Create `src/routes/api.receipts.$id.ts` per contracts/server-functions.md: PUT (TREASURER; 413 > 1,048,576 bytes; 415 not `image/jpeg`; 409 if `RECEIPTS.head(key)` exists; `RECEIPTS.put`) and GET (member; 404/403; stream body, `Cache-Control: private, max-age=300`)
- [X] T017 [P] Create `tests/db.test.ts` *(done on `node:sqlite` via `tests/d1-stub.ts` with the real migrations: pool-workers doesn't support vitest 5)*: two `guardedWrite` calls built from the same `write_seq` → exactly one commits, the other retries and commits next; duplicate `txn_ref` → constraint error; re-inserting a ledger id → constraint error

**Checkpoint**: sign in with an email code locally (code appears in the dev log), see an empty home screen, `npx vitest run` green.

## Phase 3: User Story 1 — Merry-go-round with a transparent register (P1) 🎯 MVP

**Goal**: create group, invite, roles, payout order, record payments (split, txn IDs, photos, offline), payouts, reversals, exits, automatic fines, WhatsApp share.
**Independent test**: quickstart steps 0–4g and 7.

- [X] T018 [US1] In `src/server/actions.ts` implement reads `getMyGroups` (memberships joined to groups + PENDING invites where `invite.email = user.email`) and `getRegister(groupId)` (requireMember; all group tables; invites only for TREASURER) returning the shapes `src/api.ts` `Register` already expects
- [X] T019 [US1] In `src/server/actions.ts` implement `createGroup` (pilot check against `env.PILOT_CREATORS` → NOT_PILOT; validation; inserts group, constitution v1, creator membership TREASURER in one batch), `inviteMember` (TREASURER; ROLE_CONFLICT/TREASURER_LIMIT/GROUP_FULL; random token; expires +14 days; returns `{ id, link: origin + '/join/' + id + '?t=' + token }`), `acceptInvite` (NOT_FOUND/INVITE_EXPIRED/INVITE_USED/WRONG_EMAIL/GROUP_FULL/ROLE_CONFLICT/TREASURER_LIMIT; WAITING if cycle ≥ 1 exists), `assignRole` (before cycle 1 only, else NOT_APPROVED), `drawPayoutOrder` (TREASURER, before cycle 1; seeded shuffle from `rules.ts`; opens cycle 1), `setLocale` — port logic from `amplify/functions/record-entry/handler.ts`
- [X] T020 [US1] In `src/server/actions.ts` implement `recordPayment` via `guardedWrite`: CLOCK_INVALID, TXN_REQUIRED, POSSIBLE_DUPLICATE (cash, other treasurer, 10 min, unless `confirmDuplicate`), allocation with `rules.ts` (contribution/UT share → levy → fines → cover; OVERPAYMENT), parts `{paymentId}#n`, `txn_ref` insert (constraint → DUPLICATE_TXN), `receiptKey` must exist in R2, auto-reversal of a fine when `recordedAt ≤ deadline` makes the member fully paid, `last_payment_method`; a resend of an existing `paymentId` returns the existing parts
- [X] T021 [US1] In `src/server/actions.ts` implement `recordEntry` for PAYOUT and REFUND (PAYOUT_BLOCKED until all due members fully paid; cycle COMPLETE; next cycle opened via `openNextCycle` incl. pending constitution adoption; rotation end → `rotations_completed++`, EXITING → EXITED), `reverseEntry` (ALREADY_REVERSED; a payment's parts reversed together; delete its `txn_ref` in the same batch) and `exitMember` (FR-016 by payout position) — all via `guardedWrite`, all idempotent on `id`
- [X] T022 [US1] Implement the fines job in `src/server/jobs.ts`: for OPEN cycles with `deadline ≤ now`, `fines_applied_at IS NULL`, `late_fine > 0` → FINE per short member (id `fine#{groupId}#{cycle}#{userId}`, `recorded_by 'system'`) + `fines_applied_at` in one `guardedWrite` per cycle; plus invite expiry (PENDING → EXPIRED)
- [X] T023 [US1] Move pages to file routes: `src/routes/index.tsx` (Groups; drop `fetchAuthSession({ forceRefresh })`, just invalidate `getMyGroups`), `src/routes/join.$inviteId.tsx` (Join; `validateSearch { t }`; drop the session refresh), `src/routes/g.$groupId.tsx` (layout with `GroupNav`, `Outlet`), `src/routes/g.$groupId.index.tsx` (Register), `src/routes/g.$groupId.rules.tsx` (Rules); keep components in `src/pages/` and update `Link` paths from hash routes to path routes; delete `src/router.tsx` code-based routes
- [ ] T024 [US1] Run quickstart steps 0–4g and 7 on `npm run dev` (two browser profiles), including airplane-mode recording and the concurrency check 4g; fix what fails

**Checkpoint**: US1 fully usable; this is the MVP.

## Phase 4: User Story 2 — Welfare fund with vote-based use (P2)

**Goal**: proposals, 7-day votes with early close, welfare payouts and covers unlocked by passed votes.
**Independent test**: quickstart step 5.

- [X] T025 [US2] In `src/server/actions.ts` implement `propose` (NOT_ELIGIBLE; payload via `rules.proposalError`; eligible ids frozen; `closes_at` +7 days) and `vote` (CLOSED/NOT_ELIGIBLE; `vote` PK → ALREADY_VOTED; recount from `vote` rows; `rules.decide`; on PASSED apply RULE_CHANGE/INVESTED_PERCENT via new `constitution_version` effective next cycle (immediately before cycle 1) and ROLE_CHANGE at once or store `result` = error code)
- [X] T026 [US2] Extend `recordEntry` in `src/server/actions.ts` with WELFARE_OUT and WELFARE_COVER: passed, unused proposal as `refId`; amount ≤ voted amount and ≤ welfare balance; cover ≤ member shortfall
- [X] T027 [US2] Add vote expiry to `src/server/jobs.ts` (OPEN with `closes_at ≤ now` → REJECTED, `decided_at`) and create routes `src/routes/g.$groupId.votes.tsx` and `src/routes/g.$groupId.welfare.tsx` rendering `src/pages/Votes.tsx` and `src/pages/Welfare.tsx`
- [ ] T028 [US2] Run quickstart step 5 (set `closes_at` in the past with `wrangler d1 execute groupsave --local --command "…"`, trigger the cron with `curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=*/15+*+*+*+*"` — check the path against the Cloudflare Vite plugin docs if it 404s)

## Phase 5: User Story 3 — Unit trust with multi-signatory withdrawals (P3)

**Goal**: phase-gated unit-trust deposits, valuations, quarterly review, withdrawals approved by N signatories.
**Independent test**: quickstart step 6.

- [X] T029 [US3] Extend `recordEntry` in `src/server/actions.ts` with UT_DEPOSIT (source WELFARE, ≤ welfare), UT_VALUATION (amount ≥ 0; sets `last_review_at`, clears `review_due`) and UT_WITHDRAWAL (`refId` = APPROVED request, equal amount → EXECUTED), all LOCKED by `rules.utLockReason`; first deposit sets `last_review_at`; PAYOUT to a member with `invest_payout` while unlocked becomes UT_DEPOSIT source PAYOUT
- [X] T030 [US3] In `src/server/actions.ts` implement `requestWithdrawal` (TREASURER; LOCKED; ≤ latest valuation → else VALIDATION) and `approveWithdrawal` (SIGNATORY; `approval` PK → ALREADY_APPROVED; CLOSED if not PENDING; APPROVED when count ≥ `signatories_required`)
- [X] T031 [US3] Add the quarterly review job to `src/server/jobs.ts` (`last_review_at ≤ now − 90 days` and `review_due = 0` → 1) and create `src/routes/g.$groupId.unit-trust.tsx` rendering `src/pages/UnitTrust.tsx`
- [ ] T032 [US3] Run quickstart step 6

## Phase 6: User Story 4 — Invested share by vote (P4)

**Goal**: after 12 months, members vote an invested percentage and can opt to invest their payout.
**Independent test**: backdate `savings_group.started_at` by 13 months locally, pass an INVESTED_PERCENT vote, record a payment and a payout.

- [X] T033 [US4] In `src/server/actions.ts` enforce LOCKED for INVESTED_PERCENT proposals under 12 months (`rules.isYearOld`) and implement `setInvestPayout` (own membership; LOCKED under 12 months); confirm `recordPayment` splits CONTRIBUTION/UT_DEPOSIT with the cumulative rule (existing `rules.ts` tests cover the arithmetic)
- [ ] T034 [US4] Run the US4 independent test above on `npm run dev`

## Phase 7: Polish & cross-cutting

- [X] T035 Delete `amplify/`, `amplify_outputs.json`, `amplify.yml`, `.amplify/` *(the two untracked sandbox outputs are gitignored and kept until T039)*; `rg -i "amplify|cognito|appsync" src tests` returns nothing; `npx tsc --noEmit` and `npx vitest run` green
- [X] T036 [P] Add a test in `tests/rules.test.ts` (or `tests/db.test.ts`) that fails if any file in `src/server/` contains `UPDATE ledger_entry` or `DELETE FROM ledger_entry` (research R2)
- [ ] T037 Deploy: `npx wrangler login` (owner), `npx wrangler d1 create groupsave` + `r2 bucket create groupsave-receipts` (if not done), `npx wrangler d1 migrations apply groupsave --remote`, `wrangler secret put BETTER_AUTH_SECRET`, `PILOT_CREATORS` and `RESEND_API_KEY`, set `EMAIL_FROM` to an address on a domain verified in Resend, `npm run deploy`; sign in on the `*.workers.dev` URL
- [ ] T038 Run the full quickstart walk-through on the deployed Worker from a low-end Android phone on 3G, including airplane-mode recording (owner)
- [ ] T039 Tear down the AWS Amplify sandbox (`npx ampx sandbox delete`) and the Amplify Hosting app `groupsave` — only after the owner confirms T038 (owner decision)
- [ ] T040 [P] *(deferred — product owner)* Fill `src/i18n/lg.json`; then make the sign-in email bilingual in `src/server/auth.ts`

## Dependencies

- Setup (T001–T006) → Foundational (T007–T017) → US1 (T018–T024) → US2, US3, US4.
- US2, US3 and US4 all extend `src/server/actions.ts` and `jobs.ts`, so run them in order
  (P2 → P3 → P4); each is independently testable once done.
- T035 after US1 at the earliest (the old handler is the porting reference until then).
- T037 needs the owner's Cloudflare login; T038–T039 are owner actions.

## Parallel examples

- Setup: T004, T005, T006 together (different files).
- Foundational: T016 and T017 together after T009–T010.
- US1: T018–T021 are one file (`actions.ts`) → sequential; T022 (`jobs.ts`) and T023 (routes) can run beside them.

## Implementation strategy

1. MVP = Phases 1–3: the register works end to end on Cloudflare locally; deploy (T037) right
   after if the owner wants an early pilot.
2. Add US2 → US3 → US4, re-running each story's quickstart step.
3. Polish: remove AWS, deploy, phone walk-through, AWS teardown.
