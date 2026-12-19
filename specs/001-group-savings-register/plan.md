# Implementation Plan: Group Savings Register

**Branch**: `main` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-group-savings-register/spec.md`
**Re-plan**: constitution v2.0.0 moved the platform from AWS Amplify Gen 2 to TanStack Start on
Cloudflare Workers. The spec is unchanged; the pure rules module, outbox, i18n, share and resize
code and their tests carry over.

## Summary

A mobile-first React app that is the group's register for the Low-Risk Group Savings Plan:
merry-go-round cycles with partial payments and blocked payouts, welfare fund with time-boxed
votes, phase-gated unit-trust tracking with multi-signatory withdrawals, and vote-set invested
percentage. Members pay in through one payment that the server splits into contribution, levy,
fine and welfare-cover parts; each payment carries its method, mobile money transaction ID and an
optional receipt photo; any member can share a cycle summary to WhatsApp; the UI is in English and
Luganda; the treasurer can record offline and the phone syncs later.

Built as one TanStack Start app on one Cloudflare Worker: D1 holds all data, R2 holds receipt
photos, Better Auth handles email one-time-code sign-in (codes sent through Resend), server functions are the only writers (roles, gates, votes, signatories, duplicates),
and a Cron Trigger on the same Worker runs automatic fines, vote expiry, invite expiry and
quarterly reminders every 15 minutes.

## Technical Context

**Language/Version**: TypeScript 5.x; Workers runtime (`nodejs_compat`), Node 22 for tooling

**Primary Dependencies**: `@tanstack/react-start`, `@tanstack/react-router`,
`@tanstack/react-query` (+ IndexedDB persister), React 19, Vite, `@cloudflare/vite-plugin`,
`wrangler`, `better-auth` (email OTP plugin), `idb-keyval`, `@ui-sdk/react` + `@ui-sdk/core`
(accessible unstyled components, beta: Button, Input, Textarea, Checkbox, OTP input, confirm dialog)

**Storage**: Cloudflare D1 (SQLite; plain SQL migrations in `migrations/`); R2 private bucket
`receipts` (receipt photos); IndexedDB on the phone (outbox, queued photos, last-loaded register)

**Testing**: Vitest — `rules.ts` (ledger/balances/gates/fines/votes), outbox ordering, WhatsApp
summary, Luganda key coverage; the write guard and append-only ledger
against the real migrations on `node:sqlite` (`tests/d1-stub.ts` stands in for `cloudflare:workers`); quickstart walk-through on `npm run dev`

**Target Platform**: Android Chrome first (low-end phones, 3G), any modern mobile browser;
installable PWA; Cloudflare Workers (`*.workers.dev`, custom domain later)

**Project Type**: Web application (single full-stack TanStack Start project)

**Performance Goals**: New entry visible to members < 1 min (SC-003, 30 s polling); queued
entries synced or rejected < 1 min after the app is open with a connection (SC-008)

**Constraints**: Integer UGX; append-only ledger; server-side authorization; record-only (no
payments); photos ≤ ~300 KB (server refuses > 1 MB); English + Luganda; works offline for
recording (FR-022); pilot groups only until data-protection work is done (spec release gate).
Sign-in emails need a Resend API key and a domain verified in Resend (research R3).

**Scale/Scope**: v1 pilot: ≤ 20 groups × 2–30 members (pilot creators allow-listed); ~10 screens

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How the design complies | Status |
|---|---|---|
| I. Integer-exact money | `amount INTEGER NOT NULL CHECK (amount >= 0)`; balances derived by summing entries in `rules.ts` | ✅ |
| II. Append-only ledger | No UPDATE/DELETE statement on `ledger_entry` exists in the code; corrections by REVERSAL (a payment's parts reversed together). Offline items live in the client outbox and are not ledger entries until the server accepts them | ✅ |
| III. Rules are data | `constitution_version` rows, immutable; changes only via passed, time-boxed proposals | ✅ |
| IV. Least privilege | Every server function: session → `membership` row for the group → role check; every read query has `WHERE group_id = ?` after that check; system entries only from the cron job (fines and their reversal); signatories approve unit-trust withdrawals, welfare payouts by vote; receipt photos only via membership-checked routes | ✅ |
| V. Cloudflare-native, offline-first | One Worker: Start + D1 + R2 + Cron; Resend for sign-in emails only; app shell cached by a service worker, client-rendered routes, outbox for treasurer writes; no money movement, no provider APIs | ✅ |
| VI. Simplicity | Plain SQL (no ORM); one `actions.server.ts` behind a single `rpc` server function; one `jobs.server.ts`; write guard is a unique constraint, not a lock service; hand-written ~40-line service worker; i18n = two JSON files | ✅ |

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
│   ├── server-functions.md # server functions, routes, errors, cron jobs
│   └── outbox.md           # client offline queue contract
└── tasks.md                # /speckit-tasks (regenerate after this plan)
```

### Source Code (repository root)

```text
wrangler.jsonc                 # main: src/server.ts; d1 DB, r2 RECEIPTS, vars EMAIL_FROM,
                               # triggers.crons ["*/15 * * * *"], nodejs_compat
vite.config.ts                 # cloudflare({ viteEnvironment: { name: 'ssr' } }), tanstackStart({ spa }), react()
migrations/
├── 0001_auth.sql              # Better Auth tables (generated by its CLI, committed)
└── 0002_register.sql          # groups, memberships, cycles, ledger, votes, … (data-model.md)
public/
├── sw.js                      # app-shell + hashed-asset cache (research R11)
└── manifest.webmanifest
src/
├── server.ts                  # Worker entry: { fetch: start handler, scheduled: runJobs }
├── router.tsx                 # createRouter, defaultSsr: false
├── routes/
│   ├── __root.tsx             # shell, sign-in gate, language switch, online dot
│   ├── index.tsx              # my groups + pending email invites
│   ├── join.$inviteId.tsx
│   ├── g.$groupId.tsx         # layout + GroupNav
│   ├── g.$groupId.index.tsx   # register
│   ├── g.$groupId.{welfare,votes,unit-trust,rules}.tsx
│   ├── api.auth.$.ts          # Better Auth handler (GET/POST)
│   └── api.receipts.$id.ts    # PUT (treasurer upload ≤ 1 MB) / GET (member view) → R2
├── server/
│   ├── rules.ts               # pure domain rules (moved from amplify/functions/record-entry)
│   ├── db.server.ts           # env.DB helpers: one(), all(), Tx + writeGroup (write guard)
│   ├── auth.server.ts         # betterAuth({ database: D1, emailOTP → Resend fetch })
│   ├── session.server.ts      # requireUser() from the request's session cookie
│   ├── actions.server.ts      # every action by name (contracts/server-functions.md)
│   ├── rpc.functions.ts       # the one createServerFn: { name, args } → actions[name]
│   └── jobs.server.ts         # cron: fines, vote expiry, invite expiry, quarterly review
├── api.ts                     # client: useRegister / useMyGroups / useCall over server fns
├── offline/outbox.ts          # unchanged contract (photo step now PUT /api/receipts/:id)
├── i18n/{en.json,lg.json,index.ts}
├── lib/{share.ts,resizeImage.ts}
└── components/                # page bodies reused from src/pages/*
tests/
├── rules.test.ts  outbox.test.ts  share.test.ts  i18n.test.ts
└── db.test.ts                 # write guard + unique constraints on local D1
```

**Structure Decision**: One TanStack Start project; everything server-side lives in
`src/server/` and is reached only through server functions, two API routes and the cron entry.
`amplify/`, `amplify_outputs.json` and the AWS packages are removed. All business rules stay in one
pure module so they are unit-testable without Cloudflare.

## Complexity Tracking

No principle violations. Dependencies, for the record:

| Dependency | Why needed | Simpler alternative rejected because |
|---|---|---|
| `better-auth` | Email OTP with attempt limits, expiry, sessions, cookie handling, auto sign-up — security code | Hand-rolled OTP + sessions: small but security-critical; easy to get rate limits and timing wrong |
| `idb-keyval` (~600 B) | Outbox and photo blobs must survive restarts; localStorage can't hold blobs | Raw IndexedDB API: same result, ~5× the code |
| `@ui-sdk/react` + `@ui-sdk/core` (beta) | Owner asked for it; gives an accessible confirm dialog (replaces `window.confirm`), a 6-box OTP field with paste/autofill, and consistent controls themed through `--ui-*` tokens | Native elements only: fine, but no in-app confirm or OTP field. Selects stay native (the Android picker beats a custom listbox on low-end phones). Pin the version while it is beta |
| ~40-line D1 stand-in on `node:sqlite` (`tests/d1-stub.ts`) | Write guard and unique constraints are SQL behaviour; tested on SQLite with the real migrations | `@cloudflare/vitest-pool-workers` would run workerd, but supports only vitest 4 (project is on 5); switch when it catches up |
