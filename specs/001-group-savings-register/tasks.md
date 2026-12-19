---
description: "Tasks for Group Savings Register (Amplify Gen 2, React, offline-capable, English + Luganda)"
---

# Tasks: Group Savings Register

**Input**: Design documents from `/specs/001-group-savings-register/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/graphql.md, contracts/outbox.md, quickstart.md

**Tests**: Required by the constitution for ledger/balance logic (`tests/rules.test.ts`). The plan
also lists small tests for the offline outbox, WhatsApp summary and Luganda key coverage. No
other test suites.

**Luganda**: translations are supplied later by the product owner. Until then `lg.json` is empty
and every Luganda screen falls back to English. T050 and T051 are deferred.

**Organization**: Grouped by user story (spec.md priorities P1–P4).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: US1–US4 from spec.md

## Path Conventions

Amplify Gen 2 full-stack at repo root: backend in `amplify/`, React app in `src/`, tests in
`tests/` (plan.md → Project Structure).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization

- [X] T001 Scaffold a React 19 + Vite + TypeScript app at repo root (`npm create vite@latest . -- --template react-ts`), then add Amplify Gen 2 with `npm create amplify@latest`, producing `package.json`, `src/main.tsx`, `amplify/backend.ts`, `amplify/auth/resource.ts`, `amplify/data/resource.ts`
- [X] T002 Add runtime deps `aws-amplify`, `@aws-amplify/ui-react`, `idb-keyval`; Lambda deps `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/s3-presigned-post`, `@aws-sdk/client-cognito-identity-provider`; dev deps `vitest`, `vite-plugin-pwa` in `package.json`; add script `"test": "vitest run"`
- [X] T003 [P] Configure `vite-plugin-pwa` in `vite.config.ts` (registerType `autoUpdate`, precache all built assets, app name, theme colour, 192/512 icons in `public/`) so the app opens offline (research R11)
- [X] T004 [P] Add `.gitignore` entries for `amplify_outputs.json`, `.amplify/`, `node_modules/`, `dist/`
- [X] T005 Configure AWS credentials (`aws configure sso` or IAM profile), run `npx ampx sandbox` once to confirm deploy and `amplify_outputs.json`, and set `npx ampx sandbox secret set PILOT_CREATORS` (research R17; needs an AWS account)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Auth, core data, the single writer function, shared rules, i18n shell — needed by every story

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T006 Configure email one-time-code (passwordless) sign-in and the standard `locale` user attribute in `amplify/auth/resource.ts`; verify exact `defineAuth` option names against current Amplify Gen 2 docs (research R3, R10)
- [X] T007 Define core models in `amplify/data/resource.ts` per data-model.md: `SavingsGroup`, `ConstitutionVersion`, `Invite` (group read + invitee owner auth on `email` claim), `Membership` (incl. `lastPaymentMethod`), `Cycle`, `LedgerEntry` (all types from the data-model type table, `paymentId`, `source`, `paymentMethod`, `transactionId`, `receiptKey`, `recordedAt`, `syncedAt`, `recordedBy`), `UserProfile`; group models get only `allow.groupDefinedIn('groupId').to(['read'])`; function-only `TxnRef`. Then deploy to the sandbox and verify whether `observeQuery` delivers updates under dynamic group auth; record the result in research R1 (research R1) — *models done and deployed to the ap-south-1 sandbox; live updates use TanStack Query polling (30 s) instead of `observeQuery`, which sidesteps the dynamic-group subscription question; revisit only if 30 s feels slow in the pilot. `UserProfile` was dropped: language is the Cognito `locale` attribute.*
- [X] T008 Create `amplify/functions/record-entry/resource.ts` and `amplify/functions/record-entry/handler.ts` skeleton (dispatch on `event.fieldName`, typed errors `{ code }` from contracts/graphql.md, `PILOT_CREATORS` secret in env); register in `amplify/backend.ts`; add `allow.resource(recordEntry)` to the schema; grant IAM `cognito-idp:CreateGroup` and `cognito-idp:AdminAddUserToGroup` on the user pool in `amplify/backend.ts`
- [X] T009 [P] Create `amplify/storage/resource.ts`: private bucket, path `receipts/*` with `allow.resource(recordEntry).to(['read','write'])` only; register in `amplify/backend.ts` (research R8)
- [X] T010 Implement pure helpers in `amplify/functions/record-entry/rules.ts`: `isReversed` (incl. whole-payment reversal), `paidThisCycle`, `isFullyPaid`, `pot`, `welfare`, `owes(member)` (contribution, levy, fines, cover), `utBookValue`, `utValue`, `normaliseTxnId`, `txnRequired(method)`, `canHoldRole` (treasurer ≠ signatory, 1–2 treasurers), `groupSizeOk` (2–30), `checkRecordedAt(recordedAt, now, cycleStart)` — integers only, reversed entries excluded (data-model.md → Derived values)
- [X] T011 [P] Unit tests for T010 in `tests/rules.test.ts`: pot + welfare + UT reconcile to entry sums; unpaid FINE does not raise welfare, FINE_PAYMENT does; reversal exclusion incl. whole payment; role and group-size limits; clock bounds
- [X] T012 [P] Create `src/i18n/en.json` (all UI strings, `error.<CODE>` for every code in contracts/graphql.md, payment method and entry type names), `src/i18n/lg.json` as `{}` (translations supplied later), and `src/i18n/index.ts` exporting `t(key, vars)` with English fallback, `setLanguage`, `getLanguage`, `formatUGX(n)` → `UGX 50,000` via `Intl.NumberFormat('en-UG')`, `formatDate(iso)` in `Africa/Kampala`
- [X] T013 [P] `tests/i18n.test.ts`: `formatUGX(50000) === 'UGX 50,000'`; with language `lg` and an empty `lg.json`, `t()` returns the English text (never a key); print the count of untranslated keys without failing
- [X] T014 Wire `src/main.tsx` and `src/App.tsx`: `Amplify.configure(outputs)`, `<Authenticator>` (Luganda vocabulary hook via `I18n.putVocabulariesForLanguage('lg', …)` left empty until translations arrive), language switcher (localStorage before sign-in, `updateUserAttributes({ locale })` after), simple router incl. `/join/:id`, online/offline indicator, `fetchAuthSession({ forceRefresh: true })` after joining a group

**Checkpoint**: sandbox deploys; a user signs in with an email code; switching to Luganda shows English fallback; `npm test` green.

---

## Phase 3: User Story 1 – Merry-go-round with a transparent register (Priority: P1) 🎯 MVP

**Goal**: A pilot treasurer creates a group, invites members by email or link, and runs a full rotation: one-payment-per-pay-in split into contribution, levy and fine payments; MoMo/Airtel IDs; optional photos; offline recording; automatic late fines; blocked payouts; exits and refunds. Every member sees the same register and can share it to WhatsApp.

**Independent Test**: quickstart.md steps 0–4f and 7.

### Server

- [X] T015 [US1] Add custom mutations `createGroup`, `inviteMember`, `acceptInvite`, `assignRole`, `drawPayoutOrder`, `recordPayment`, `recordEntry`, `reverseEntry`, `exitMember`, `getReceiptUploadUrl`, `getReceiptUrl` to `amplify/data/resource.ts` with args/returns from contracts/graphql.md, each `a.handler.function(recordEntry)` and `allow.authenticated()`
- [X] T016 [US1] Implement in `amplify/functions/record-entry/handler.ts`: `createGroup` (NOT_PILOT check against `PILOT_CREATORS`; SavingsGroup + ConstitutionVersion v1 + caller TREASURER Membership + Cognito group `groupId`), `inviteMember` (random token, 14-day expiry, returns link; ROLE_CONFLICT, TREASURER_LIMIT, GROUP_FULL), `acceptInvite` (token, single use, email match, expiry, size and role checks, add to Cognito group), `assignRole`, `drawPayoutOrder` (lottery with stored seed; creates cycles with startsAt/deadline)
- [X] T017 [US1] Add to `amplify/functions/record-entry/rules.ts`: `allocatePayment(amount, owes, investedPercent, investedSoFar)` (contribution → levy → fines oldest first → cover; cumulative floor for invested share; remainder → OVERPAYMENT), `payoutAllowed(cycle, entries, members)` (every due member fully paid), `exitSettlement`, `rotationEnd(group, memberships)` (EXITING → EXITED, refunds due), `lateMembers`, `fineToReverse(payment, cycle, entries)`, `possibleCashDuplicate(payment, recent)` (other treasurer, same member/cycle/amount, ≤ 10 min)
- [X] T018 [P] [US1] Tests for T017 in `tests/rules.test.ts`: 55,000 → contribution + levy; 60,000 with a fine owed → + fine payment; overpayment; invested split never drifts across partial payments; payout blocked/allowed; both exit cases and rotation end; late members; late-sync fine reversal; cash duplicate window
- [X] T019 [US1] Implement `recordPayment` in `amplify/functions/record-entry/handler.ts`: TREASURER check, retry by `id`, CLOCK_INVALID, TXN_REQUIRED, `TxnRef` per payment (DUPLICATE_TXN, orphan takeover), POSSIBLE_DUPLICATE unless `confirmDuplicate`, create parts `{id}#n` from `allocatePayment`, late-sync fine REVERSAL by `system`, update `Membership.lastPaymentMethod`
- [X] T020 [US1] Implement `recordEntry` for PAYOUT and REFUND in `amplify/functions/record-entry/handler.ts`: method + TXN rules, PAYOUT_BLOCKED via `payoutAllowed`, payout amount = pot, cycle OPEN → COMPLETE and next cycle OPEN, on last payout `rotationsCompleted++` and `rotationEnd`
- [X] T021 [US1] Implement `reverseEntry` (target entry or whole payment; ALREADY_REVERSED; deletes the payment's `TxnRef`) and `exitMember` (`exitSettlement`, retry-safe) in `amplify/functions/record-entry/handler.ts`
- [X] T022 [US1] Implement `getReceiptUploadUrl` (TREASURER; presigned POST to `receipts/{groupId}/{id}.jpg`, 5 min, `Content-Type: image/jpeg`, `content-length-range` 1–1,048,576) and `getReceiptUrl` (group member; presigned GET, 5 min) in `amplify/functions/record-entry/handler.ts`; validate `receiptKey` in `recordPayment`/`recordEntry`
- [X] T023 [US1] Create `amplify/functions/scheduler/resource.ts` (every 15 min; check Gen 2 schedule syntax) and `amplify/functions/scheduler/handler.ts` with jobs Fines (if `lateFine > 0`: FINE `fine#{cycleId}#{userId}` per `lateMembers`, recordedBy `system`, set `finesAppliedAt`) and Invite expiry; register in `amplify/backend.ts` with data access (research R5)

### Client

- [X] T024 [P] [US1] Implement `src/offline/outbox.ts` per contracts/outbox.md (ops incl. `recordPayment`; FIFO per group; photo via presigned POST with 3 retries; network → PENDING; business codes → REJECTED; `confirm(id)` for POSSIBLE_DUPLICATE; triggers start/online/visible/30 s; session check; owner `userId`)
- [X] T025 [P] [US1] `tests/outbox.test.ts` with mocked API and `idb-keyval`: FIFO order, REJECTED doesn't block next, network error retried, same `id` resent after lost response, `confirm` resends with `confirmDuplicate`, other user's items not sent
- [X] T026 [P] [US1] *(done with the TanStack Query IndexedDB persister instead of a separate file)* Implement `src/offline/snapshot.ts`: save last-loaded register per group after each load; load when offline; expose `loadedAt`
- [X] T027 [P] [US1] Implement `src/lib/resizeImage.ts`: canvas resize to max 1280 px, JPEG quality 0.7, step down until ≤ ~300 KB, returns Blob
- [X] T028 [P] [US1] Implement `src/lib/share.ts`: `buildCycleSummary(data, lang)` (group, cycle, recipient, deadline, paid ✅ / owes ❌ incl. fines owed, pot, welfare; never transaction IDs or photos) and `shareToWhatsApp(text)` (`navigator.share`, fallback `https://wa.me/?text=`); `tests/share.test.ts` asserts no transaction IDs and English fallback for `lg`
- [X] T029 [P] [US1] Pages `src/pages/Groups.tsx` (my groups; create group with constitution fields and 2–30 hint; pending email invites with accept) and `src/pages/Join.tsx` (`/join/:id?t=` accept, errors translated)
- [X] T030 [P] [US1] Page `src/pages/Rules.tsx`: constitution and past versions, members with roles, payout order; treasurer: create invite (email or copy link), assign roles, draw payout order before cycle 1
- [X] T031 [US1] Page `src/pages/Register.tsx`: current cycle (recipient, deadline, pot), per member paid / owes (contribution, levy, fines) / late / "refund due"; ledger grouped by payment with method, transaction ID, receipt thumbnail (tap → `getReceiptUrl`), recordedAt + syncedAt; live via `observeQuery` or 30 s polling per research R1; offline from snapshot with "last updated" banner; outbox rows "not yet synced" / "rejected: <reason>" with dismiss and "Save anyway" for POSSIBLE_DUPLICATE
- [X] T032 [US1] Treasurer actions on `src/pages/Register.tsx`: "Paid in full" per member row (pre-fills amount owed + `lastPaymentMethod`), payment form (amount, method, transaction ID required for MoMo/Airtel, optional photo → `resizeImage`), payout/refund, reverse, exit — all through `outbox.enqueue`; "Share to WhatsApp" for every member
- [X] T033 [US1] CSV export + print stylesheet on `src/pages/Register.tsx` (FR-013): headers in chosen language (English fallback), one row per ledger part with paymentId, method, transaction ID, recordedAt, syncedAt

**Checkpoint**: US1 independently usable — a pilot group can replace its paper book.

---

## Phase 4: User Story 2 – Welfare fund with time-boxed votes (Priority: P2)

**Goal**: Welfare payouts and welfare covers only after a passed vote; votes pass/fail early or expire after 7 days; rule and role changes via the same votes.

**Independent Test**: quickstart.md step 5.

- [X] T034 [US2] Add models `Proposal` (createdAt, closesAt, eligibleCount, yesCount, noCount, status) and `Vote` (id `{proposalId}#{userId}`) read-only to group, plus mutations `propose`, `vote` in `amplify/data/resource.ts`
- [X] T035 [US2] Add `decide(yes, no, eligible)` and `eligibleAt(memberships)` to `amplify/functions/record-entry/rules.ts`; tests in `tests/rules.test.ts` (early pass, early fail, tie fails, non-voters count as no)
- [X] T036 [US2] Implement `propose` (freeze eligibleCount, closesAt +7 days, LOCKED for INVESTED_PERCENT < 12 months) and `vote` (NOT_ELIGIBLE, ALREADY_VOTED, CLOSED; `decide`; on PASS: RULE_CHANGE → new ConstitutionVersion from next cycle; ROLE_CHANGE / WELFARE_OUT / WELFARE_COVER → unlock by `refId`) in `amplify/functions/record-entry/handler.ts`
- [X] T037 [US2] Extend `recordEntry` in `amplify/functions/record-entry/handler.ts` for WELFARE_OUT (method + TXN rules) and WELFARE_COVER (member, cycle, amount ≤ shortfall) — both require PASSED proposal `refId` (NOT_APPROVED); `paidThisCycle` already counts covers and `allocatePayment` already repays them
- [X] T038 [US2] Add Vote expiry job to `amplify/functions/scheduler/handler.ts`: OPEN proposals with `closesAt ≤ now` → REJECTED
- [X] T039 [P] [US2] Pages `src/pages/Welfare.tsx` (balance, levies, fine payments, covers owed, payouts) and `src/pages/Votes.tsx` (open proposals with countdown and yes/needed, vote buttons disabled offline, history); covers owed shown in `src/lib/share.ts` summary

**Checkpoint**: US1 + US2 work independently.

---

## Phase 5: User Story 3 – Unit-trust tracking with multi-signatory withdrawals (Priority: P3)

**Goal**: After one rotation, record unit-trust deposits and valuations; withdrawals need N distinct signatories (never the treasurer); quarterly review reminder.

**Independent Test**: quickstart.md step 6.

- [X] T040 [US3] Add models `WithdrawalRequest`, `Approval` (read-only to group) and mutations `requestWithdrawal`, `approveWithdrawal` in `amplify/data/resource.ts`
- [X] T041 [US3] Add `utUnlocked(group, memberships, constitution)` and `withdrawalApproved(approvals, required)` to `amplify/functions/record-entry/rules.ts`; tests in `tests/rules.test.ts`
- [X] T042 [US3] Implement `requestWithdrawal`, `approveWithdrawal` (SIGNATORY only, distinct, ALREADY_APPROVED) and UT_DEPOSIT (`source = WELFARE`) / UT_VALUATION / UT_WITHDRAWAL in `recordEntry` (LOCKED, NOT_APPROVED) in `amplify/functions/record-entry/handler.ts`; UT_VALUATION sets `lastReviewAt` and clears `reviewDue`
- [X] T043 [US3] Add Quarterly review job to `amplify/functions/scheduler/handler.ts`: `reviewDue = true` when UT active and `lastReviewAt` > 90 days
- [X] T044 [P] [US3] Page `src/pages/UnitTrust.tsx`: locked state with reason, deposits (with photos), valuations, growth to date, "returns not guaranteed / not financial advice" notice, withdrawal requests with approval progress, review-due banner

**Checkpoint**: US1–US3 work independently.

---

## Phase 6: User Story 4 – Controlled growth by vote (Priority: P4)

**Goal**: After 12 months, a vote sets an invested percentage of contributions; members may opt to invest their payout.

**Independent Test**: 12-month-old group (sandbox: backdate `startedAt`) passes a 20% vote; next 50,000 contribution records CONTRIBUTION 40,000 + UT_DEPOSIT 10,000; payout = pot; opted-in member's payout recorded as UT_DEPOSIT (`source = PAYOUT`).

- [X] T045 [US4] In `amplify/functions/record-entry/handler.ts`: pass the effective `investedPercent` and member's invested-so-far into `allocatePayment` in `recordPayment` (logic already in T017); add tests for 20% and odd amounts in `tests/rules.test.ts`
- [X] T046 [US4] In `amplify/functions/record-entry/handler.ts`: when the recipient has `investPayout`, record the payout as UT_DEPOSIT (`source = PAYOUT`) attributed to them instead of PAYOUT (still completes the cycle)
- [X] T047 [P] [US4] UI: invested-percent proposal and payout opt-in on `src/pages/Rules.tsx`; pot vs invested split per member on `src/pages/Register.tsx`

---

## Phase 7: Polish & Cross-Cutting Concerns

- [ ] T048 Connect the repo to Amplify Hosting (main = prod), set `PILOT_CREATORS` in the console secrets, deploy
- [ ] T049 Run the full quickstart.md walk-through on the deployed branch using a low-end Android phone on 3G, including airplane-mode recording
- [ ] T050 [P] *(deferred — product owner)* Fill `src/i18n/lg.json` and the Authenticator Luganda vocabulary in `src/main.tsx`
- [ ] T051 [P] *(deferred — after T050)* Bilingual (English + Luganda) sign-in code email via `amplify/auth/resource.ts` or a custom message trigger (research R10)

---

## Dependencies & Execution Order

- **Setup (T001–T005)** → **Foundational (T006–T014)** → user stories.
- **US1 (T015–T033)**: server T015 → T016 → T017 → T019 → T020 → T021 → T022; T023 after T017. Client T024–T030 can start once T014 is done; T031–T033 need T024, T026–T028 and the server mutations.
- **US2 (T034–T039)**: after US1 (extends `recordEntry`; covers use `allocatePayment`). T038 needs T023.
- **US3 (T040–T044)**: needs a completed rotation (US1) to test; can run alongside US2 — both edit `handler.ts`/`rules.ts`, coordinate.
- **US4 (T045–T047)**: needs US2 votes and US3 unit-trust entries.
- **Polish**: T048–T049 last; T050–T051 whenever translations arrive.

## Parallel Opportunities

- Setup: T003, T004.
- Foundational: T009, T011, T012, T013 alongside T007/T008/T010.
- US1: T018 and T024–T030 while handler tasks T019–T022 proceed.
- After US1: US2 and US3 by two developers.

### Parallel example: User Story 1

```text
Developer A: T019 → T020 → T021 → T022 (handler.ts)
Developer B: T024 outbox.ts + T025 outbox.test.ts + T026 snapshot.ts
Developer C: T027 resizeImage.ts, T028 share.ts, T029 Groups/Join, T030 Rules.tsx
```

## Implementation Strategy

1. **MVP** = Phases 1–3 (T001–T033): replaces the paper register for pilot groups — invites,
   split payments with MoMo IDs and photos, offline recording, automatic fines, WhatsApp sharing,
   English UI with Luganda switch ready for translations.
2. Then US2 → US3 → US4, mirroring the savings plan's phases; validate each with its test.
3. Before wider launch: Luganda translations (T050–T051) and the deferred data-protection work.
