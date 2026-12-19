# Implementation Plan: Group Savings Register

**Branch**: `001-group-savings-register` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-group-savings-register/spec.md`

## Summary

A mobile-friendly React web app that is the group's register for the Low-Risk Group Savings Plan:
merry-go-round cycles with partial payments and blocked payouts, welfare fund with time-boxed
votes, phase-gated unit-trust tracking with multi-signatory withdrawals, and vote-set invested
percentage. Members pay in through one payment that the server splits into contribution, levy,
fine and welfare-cover parts; each payment carries its method, mobile money transaction ID and an
optional receipt photo; any member can share a cycle summary to WhatsApp; the UI is in English and Luganda; the
treasurer can record offline and the phone syncs later. Built on AWS Amplify Gen 2: Cognito email
OTP auth, AppSync/DynamoDB data with per-group authorization, S3 for receipt photos, one Lambda
that is the only writer (roles, gates, votes, signatories, duplicates), and one scheduled Lambda
for automatic fines, vote expiry and quarterly reminders.

## Technical Context

**Language/Version**: TypeScript 5.x; Node.js 20+ (Lambda runtime)

**Primary Dependencies**: `@aws-amplify/backend`, `@aws-amplify/backend-cli` (`ampx`),
`aws-amplify` v6, `@aws-amplify/ui-react`, React 19 + Vite, `vite-plugin-pwa` (offline app
shell), `@tanstack/react-router` (hash history, so invite links work on any static host), `@tanstack/react-query` with its IndexedDB persister (polling, offline reading of the last-loaded data), `idb-keyval` (IndexedDB outbox); in the Lambda:
`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/s3-presigned-post`,
`@aws-sdk/client-cognito-identity-provider`

**Storage**: DynamoDB via Amplify Data (`a.model`); S3 via Amplify Storage (receipt photos);
IndexedDB on the phone (outbox, queued photos, last-loaded register)

**Testing**: Vitest — `rules.ts` (ledger/balances/gates/fines/votes), outbox ordering, WhatsApp
summary, Luganda key coverage; sandbox walk-through (quickstart.md)

**Target Platform**: Android Chrome first (low-end phones, 3G), any modern mobile browser;
installable PWA; hosted on Amplify Hosting

**Project Type**: Web application (Amplify full-stack: `amplify/` backend + `src/` frontend)

**Performance Goals**: New entry visible to members < 1 min (SC-003, via `observeQuery`);
queued entries synced or rejected < 1 min after the app is open with a connection (SC-008)

**Constraints**: Integer UGX; append-only ledger; server-side authorization; record-only (no
payments); photos ≤ ~300 KB; English + Luganda; works offline for recording (FR-022); pilot
groups only until data-protection work is done (spec release gate)

**Scale/Scope**: v1 pilot: ≤ 20 groups × 2–30 members (pilot creators allow-listed); ~10 screens

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How the design complies | Status |
|---|---|---|
| I. Integer-exact money | `amount: a.integer().required()`; balances derived by summing entries in `rules.ts` | ✅ |
| II. Append-only ledger | Clients have read-only access; only the two functions create entries; no update/delete; fines waived and corrections made by REVERSAL (a payment's parts reversed together). Offline items live in a client outbox and are not ledger entries until the server accepts them | ✅ |
| III. Rules are data | `ConstitutionVersion` versioned; changes only via passed, time-boxed proposals | ✅ |
| IV. Least privilege (v1.1.1) | Per-group Cognito group + `allow.groupDefinedIn('groupId')` read-only; role, treasurer≤2, treasurer≠signatory checks in the function; system entries only for automatic fines and their reversal (amended IV); signatories approve unit-trust withdrawals only, welfare payouts by vote; receipt photos only via presigned URLs (POST with 1 MB limit); scheduler uses IAM | ✅ |
| V. Managed AWS (Amplify Gen 2) | Auth/Data/Storage/Function/Hosting only; no money movement, no provider APIs | ✅ |
| VI. Simplicity | One writer function + one scheduler; i18n = two JSON files; WhatsApp via share link; offline = small outbox over `idb-keyval` instead of a sync framework; two small deps justified below | ✅ |

Post-design re-check (after research.md, data-model.md, contracts): ✅ no violations.

## Project Structure

### Documentation (this feature)

```text
specs/001-group-savings-register/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── graphql.md          # server mutations, errors, scheduler jobs
│   └── outbox.md           # client offline queue contract
└── tasks.md                # /speckit-tasks (regenerate after this plan)
```

### Source Code (repository root)

```text
amplify/
├── backend.ts                 # defineBackend({ auth, data, storage, recordEntry, scheduler })
├── auth/resource.ts           # email OTP, `locale` attribute
├── data/resource.ts           # models + custom mutations
├── storage/resource.ts        # private bucket; receipts/* for recordEntry only
└── functions/
    ├── record-entry/          # sole writer for user actions
    │   ├── resource.ts
    │   ├── handler.ts         # auth + gates → rules.ts → writes via data client; presigned URLs
    │   └── rules.ts           # pure: balances, partial pay, payout block, exits, txn IDs,
    │                          # roles, votes (early pass/fail), fines, clock checks
    └── scheduler/             # every 15 min: fines, vote expiry, invite expiry, quarterly review
        ├── resource.ts
        └── handler.ts         # reuses ../record-entry/rules.ts
src/                           # React 19 + Vite, PWA
├── main.tsx                   # Amplify.configure, <Authenticator>, I18n vocab, SW register
├── App.tsx                    # sign-in, language switcher, online/offline indicator
├── router.tsx                 # TanStack Router routes
├── i18n/{en.json,lg.json,index.ts}
├── offline/
│   └── outbox.ts              # enqueue / flush (FIFO per group) / reject handling
├── lib/
│   ├── share.ts               # WhatsApp summary + share
│   └── resizeImage.ts         # canvas → JPEG ≤ ~300 KB
└── pages/                     # Groups (incl. invites), Join, Register, Welfare, UnitTrust, Votes, Rules
tests/
├── rules.test.ts
├── outbox.test.ts
├── share.test.ts
└── i18n.test.ts
```

**Structure Decision**: Standard Amplify Gen 2 layout. All business rules in one pure module
shared by both functions so they are unit-testable without AWS; all offline logic in
`src/offline/`.

## Complexity Tracking

No principle violations. New dependencies, for the record:

| Dependency | Why needed | Simpler alternative rejected because |
|---|---|---|
| `vite-plugin-pwa` (dev) | App must open with no network (FR-022); needs a service worker that precaches Vite's hashed assets | Hand-written service worker must track hashed file names every build — fragile |
| `idb-keyval` (~600 B) | Outbox and photo blobs must survive restarts; localStorage can't hold blobs and has ~5 MB limit | Raw IndexedDB API: same result, ~5× the code |
