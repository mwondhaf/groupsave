# Quickstart

Prereqs: Node 20+, an AWS account, credentials configured (`aws configure sso` or an IAM user)
and the account bootstrapped for CDK (the sandbox prompts on first run).

```bash
npm create amplify@latest -y          # scaffolds amplify/ into the repo (or start from Vite React template)
npx ampx sandbox                      # deploys a personal backend, writes amplify_outputs.json
npm run dev                           # Vite on http://localhost:5173
npx vitest run                        # rules, outbox, share, i18n tests
```

Validation walk-through (maps to spec stories):
0. Put your email in the pilot list: `npx ampx sandbox secret set PILOT_CREATORS` → `you@example.com`.
1. Sign in with email code; create group "Test" (50,000 weekly, levy 5,000, late fine 5,000,
   2 signatories). A non-pilot account trying to create a group → NOT_PILOT.
2. Invite one account by email (it appears after they sign in) and one by link (open it while
   signed in); both accept; draw payout order.
3. Record 3 payments of 55,000 → each splits into contribution 50,000 + levy 5,000; pot shows
   150,000, welfare 15,000. A payment of 60,000 when only 55,000 is owed → OVERPAYMENT.
   "Paid in full" pre-fills 55,000 and the last method.
4. Record payout → cycle 1 COMPLETE, cycle 2 OPEN. (US1)
4a. MTN MoMo payment without a transaction ID → TXN_REQUIRED; with ID and a photo → saved, photo
    visible to another member; same ID again → DUPLICATE_TXN. A photo over 1 MB → upload refused,
    payment saved without photo.
4b. Cash: treasurer A records 55,000 for a member, treasurer B records the same within 10 minutes
    → "possible duplicate", saved only after B confirms.
4c. Offline: Chrome DevTools Network → Offline (or airplane mode). Reload → app opens with an
    "offline" banner. Record 2 payments (one with photo) → "not yet synced". Go online → both
    sync within 1 minute, photo visible to others.
4d. Duplicate while offline: queue a MoMo ID offline, record the same ID online from the other
    treasurer, reconnect → queued one shows "rejected: duplicate transaction ID".
4e. Fines: deadline a few minutes ahead with one member unpaid → after the deadline (≤ 15 min) a
    FINE (charge) appears for that member only; welfare unchanged. Their next payment of 60,000
    splits into contribution + levy + fine payment; welfare rises by 10,000. Separately, sync an
    offline payment recorded before the deadline → fine auto-reversed with reason. With late fine
    set to 0 → no fines.
4f. Language: switch to Luganda → screens show English until translations are supplied (no keys
    or blanks); WhatsApp summary contains no transaction IDs.
5. Welfare payout proposal, 2/3 yes → passes immediately, payout recordable without signatories.
   Welfare cover: member short at payout time → cover vote passes → WELFARE_COVER unblocks payout;
   member's next payment repays the cover. A proposal with 1 yes and no other votes → rejected at
   `closesAt` (set it in the past in the sandbox and wait for the scheduler). (US2)
6. Before a full rotation, UT deposit → LOCKED. After it → allowed; withdrawal with 1 approval →
   NOT_APPROVED, with 2 → executed; the treasurer cannot approve. (US3)
7. Exit: member who already received the pot exits → EXITING, still owes; at rotation end →
   EXITED. Member who had not received it → slot removed, "refund due" until REFUND recorded.

Deploy: push repo to GitHub → Amplify console "Deploy an app" → pick branch. Each branch gets
its own backend.
