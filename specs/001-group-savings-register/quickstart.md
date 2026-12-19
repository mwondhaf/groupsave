# Quickstart

Prereqs: Node 22+, a Cloudflare account (`npx wrangler login`), and for real sign-in emails a
Resend API key with a verified sending domain (research R3). Locally, leave `RESEND_API_KEY`
empty and the sign-in code is printed in the dev server log.

```bash
npm install
npx wrangler d1 create groupsave            # put the database_id into wrangler.jsonc
npx wrangler r2 bucket create groupsave-receipts
npx wrangler d1 migrations apply groupsave --local
cp .dev.vars.example .dev.vars              # BETTER_AUTH_SECRET, PILOT_CREATORS, RESEND_API_KEY (optional)
npm run dev                                 # Vite + Workers runtime on http://localhost:5173
npx vitest run                              # rules, outbox, share, i18n, D1 constraint tests
npm run e2e                                 # browser test (e2e.com, locators only): sign-in, create group, invite, join; starts the dev server; wait 1 min between runs (code rate limit)
```

Deploy:

```bash
npx wrangler d1 migrations apply groupsave --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put PILOT_CREATORS
npx wrangler secret put RESEND_API_KEY
npm run deploy                              # vite build && wrangler deploy
```

Validation walk-through (maps to spec stories):
0. Sign in with your email code (read it from the dev server log locally).
1. Create group "Test" (50,000 weekly, levy 5,000, late fine 5,000, 2 signatories). A non-pilot
   account trying to create a group → NOT_PILOT.
2. Invite one account by email (it appears on their home screen after they sign in) and one by
   link (open it, enter an email, type the code — no separate sign-up); both accept; draw payout
   order.
3. Record 3 payments of 55,000 → each splits into contribution 50,000 + levy 5,000; pot shows
   150,000, welfare 15,000. A payment of 60,000 when only 55,000 is owed → OVERPAYMENT.
   "Paid in full" pre-fills 55,000 and the last method.
4. Record payout → cycle 1 COMPLETE, cycle 2 OPEN. (US1)
4a. MTN MoMo payment without a transaction ID → TXN_REQUIRED; with ID and a photo → saved, photo
    visible to another member; same ID again → DUPLICATE_TXN. A photo over 1 MB → upload refused,
    payment saved without photo.
4b. Cash: treasurer A records 55,000 for a member, treasurer B records the same within 10 minutes
    → "possible duplicate", saved only after B confirms.
4c. Offline: DevTools Network → Offline (or airplane mode). Reload → app opens with an "offline"
    banner. Record 2 payments (one with photo) → "not yet synced". Go online → both sync within
    1 minute, photo visible to others.
4d. Duplicate while offline: queue a MoMo ID offline, record the same ID online from the other
    treasurer, reconnect → queued one shows "rejected: duplicate transaction ID".
4e. Fines: deadline a few minutes ahead with one member unpaid → after the deadline, trigger the
    cron locally (`curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=*/15+*+*+*+*"`) → a
    FINE (charge) appears for that member only; welfare unchanged. Their next payment of 60,000
    splits into contribution + levy + fine payment; welfare rises by 10,000. Separately, sync an
    offline payment recorded before the deadline → fine auto-reversed with reason. With late fine
    set to 0 → no fines.
4f. Language: switch to Luganda → screens show English until translations are supplied (no keys
    or blanks); WhatsApp summary contains no transaction IDs.
4g. Concurrency: two browsers record payments for the same member at the same moment → both
    saved or one rejected with a clear reason; never a double allocation.
5. Welfare payout proposal, 2/3 yes → passes immediately, payout recordable without signatories.
   Welfare cover: member short at payout time → cover vote passes → WELFARE_COVER unblocks payout;
   member's next payment repays the cover. A proposal with 1 yes and no other votes → rejected
   after `closes_at` (set it in the past with `wrangler d1 execute … --local` and trigger the cron). (US2)
6. Before a full rotation, UT deposit → LOCKED. After it → allowed; withdrawal with 1 approval →
   NOT_APPROVED, with 2 → executed; the treasurer cannot approve. (US3)
7. Exit: member who already received the pot exits → EXITING, still owes; at rotation end →
   EXITED. Member who had not received it → slot removed, "refund due" until REFUND recorded.
