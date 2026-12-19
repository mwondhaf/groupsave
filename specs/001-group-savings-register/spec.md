# Feature Specification: Group Savings Register

**Feature Branch**: `001-group-savings-register`

**Created**: 2026-12-19

**Status**: Draft

**Input**: User description: "Turn the Low-Risk Group Savings Plan (merry-go-round + emergency/welfare
fund + unit trusts, phased over Foundation / Safety Net / Controlled Growth) into an app."

## Clarifications

### Session 2026-12-19

- Q: When a deadline passes with unpaid members, what happens to the payout? → A: Payout stays blocked until every member has paid, or the welfare fund covers the gap by a passed vote; the recipient always gets the full pot.
- Q: How is a member who exits mid-rotation settled? → A: By position: if they already received the pot they keep contributing until the rotation ends; if not, their payout slot is removed and their contributions are refunded at rotation end.
- Q: Can a treasurer also be a signatory? → A: No. Treasurer and signatory roles are held by different people; a treasurer cannot approve withdrawals.
- Q: How do members sign in in v1? → A: Email one-time code only; phone/SMS codes deferred to a later release.
- Q: Are partial contributions allowed? → A: Yes. Any amount can be recorded; a member is paid for the cycle once their contributions for that cycle sum to the contribution amount; a short total at the deadline is late and fined.
- Q: Must the treasurer be able to record payments with no internet connection? → A: Yes. Entries and photos queue on the phone, are marked "not yet synced", and send automatically when the connection returns; all checks run on sync.
- Q: How should v1 handle Uganda's Data Protection and Privacy Act (data stored by the cloud provider outside Uganda — AWS at the time, Cloudflare since constitution v2.0.0)? → A: Deferred. No consent screen or data-rights features in v1; must be resolved before the app is used by groups beyond a pilot.
- Q: How long does a vote stay open, and what if not everyone votes? → A: It passes as soon as yes votes exceed half of eligible members, fails as soon as that becomes impossible, and otherwise closes as failed after 7 days; not voting counts as no.
- Q: How is the late fine applied? → A: Automatically: at the deadline the system records one fine per late member per cycle; it can be waived only by a reversal with a reason.
- Q: How many treasurers can a group have? → A: Up to 2 (a main treasurer and an assistant); both can record; neither can be a signatory.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Run a merry-go-round with a transparent register (Priority: P1)

A treasurer creates a group, writes its constitution (contribution amount, frequency, deadline,
late fine, payout order), invites 8–12 members, and records each cycle's contributions and the
payout to that cycle's recipient. Every member sees the same register on their phone.

**Why this priority**: This is Phase 1 of the plan and replaces the paper book / WhatsApp note.
Alone it is a usable product.

**Independent Test**: Create a group of 3 test members, run one full rotation, and confirm every
member saw every contribution and received exactly one payout equal to the full pot.

**Acceptance Scenarios**:

1. **Given** a new group, **When** the treasurer sets contribution 50,000 UGX weekly for 10 members
   and draws a transparent lottery order, **Then** the payout schedule (who, which date) is
   visible to all members and cannot be changed without a vote.
2. **Given** an open cycle, **When** the treasurer records a member's contribution, **Then** the
   register shows it with amount, date, how it was paid, the mobile money transaction ID (if any),
   the receipt photo (if attached), and who recorded it, and the pot total updates.
6. **Given** a mobile money transaction ID already used in this group, **When** the treasurer
   records it again, **Then** the entry is rejected as a duplicate.
7. **Given** a cycle in progress, **When** any member taps "Share to WhatsApp", **Then** WhatsApp
   opens with a summary (cycle, recipient, who has paid / owes, pot, welfare balance) in that
   member's chosen language, ready to send to the group chat.
8. **Given** a member set their language to Luganda, **When** they use the app, **Then** all
   screens, labels, messages and shared summaries appear in Luganda.
3. **Given** a cycle past its deadline, **When** a member has not paid, **Then** they are marked
   late and the constitution's late fine is applied as a separate entry.
4. **Given** all contributions for a cycle are in, **When** the treasurer records the payout,
   **Then** the recipient is marked paid and the next cycle opens.
5. **Given** a recorded entry is wrong, **When** the treasurer corrects it, **Then** a reversing
   entry with a reason is added; the original stays visible.

---

### User Story 2 - Emergency / welfare fund with vote-based use (Priority: P2)

Each cycle, members also pay a small welfare levy (e.g. 5,000–10,000 UGX). The fund balance is
visible. Using the fund requires a member request and a majority vote.

**Why this priority**: Recommended in Phase 1; it is the money that later moves to unit trusts.

**Independent Test**: With levy enabled, run two cycles, raise one emergency request, vote, and
confirm the balance changes only after majority approval.

**Acceptance Scenarios**:

1. **Given** a levy is configured, **When** a member's payment is recorded, **Then** the part
   covering the levy goes to the welfare fund, separately from the rotating pot (FR-017).
2. **Given** an emergency request, **When** more than half of eligible members vote yes, **Then** the
   treasurer can record the welfare payout; otherwise it is blocked.

---

### User Story 3 - Track the unit-trust holding with multi-signatory withdrawals (Priority: P3)

After one full clean rotation, the group unlocks Phase 2. The treasurer records deposits of the
welfare fund/surplus into a money-market or income unit trust (fund name, CMA-regulated provider),
records the periodic statement value, and any withdrawal needs approval from the configured
number of signatories (2 or 3). A quarterly review reminder prompts the group.

**Why this priority**: Phase 2 of the plan; only valuable once US1/US2 are running.

**Independent Test**: Complete a rotation, record a deposit and two quarterly valuations, then
attempt a withdrawal with one signatory (blocked) and with two (allowed).

**Acceptance Scenarios**:

1. **Given** no completed rotation, **When** the treasurer opens unit-trust tracking, **Then** it
   is locked with the reason shown.
2. **Given** a recorded valuation, **When** members view the fund, **Then** they see deposits,
   current value, growth to date, and a "returns not guaranteed / not financial advice" notice.
3. **Given** a withdrawal request, **When** fewer than the required signatories approve, **Then**
   it cannot be marked executed.

---

### User Story 4 - Controlled growth: invested share by vote (Priority: P4)

After 12 months, the group can vote to send a percentage (e.g. 20–30%) of new contributions to the
unit trust, and individual members can opt to have their payout invested instead of taking the pot.

**Why this priority**: Phase 3; last to matter.

**Independent Test**: In a 12-month-old group, pass a vote setting 20%, record a contribution, and
confirm 20% goes to the unit-trust line and 80% to the pot.

**Acceptance Scenarios**:

1. **Given** a group under 12 months old, **When** a member proposes an invested percentage,
   **Then** the proposal is rejected with the reason.
2. **Given** an approved percentage, **When** contributions are recorded, **Then** the split is
   applied and shown per member.
3. **Given** a member opted to invest their payout, **When** their turn arrives, **Then** the pot
   is recorded as a unit-trust deposit attributed to that member.

### Edge Cases

- A member exits mid-rotation after already receiving the pot: status EXITING, still owes and is
  counted for every remaining cycle, becomes EXITED when the rotation ends (FR-016).
- A member exits before receiving the pot: payout slot removed, no further contributions due,
  refund of their contributions recorded at rotation end; later pots shrink accordingly (FR-016).
- Two treasurers record the same mobile money payment: second is rejected (same transaction ID).
  Same cash payment: the second treasurer is warned and must confirm (FR-017a).
- Member pays 60,000 when 50,000 contribution + 5,000 levy + 5,000 fine are owed: split into all
  three; paying 70,000 is rejected as overpayment.
- Partial contribution (paid 30,000 of 50,000): recorded as-is; member shows 20,000 outstanding
  and is late/fined if still short at the deadline (FR-007a).
- Deadline passes with unpaid members: payout stays blocked (FR-007b); the cycle shows who is
  holding it up.
- Vote ties (e.g. 5 yes / 5 no in a 10-member group) or members who never vote: the proposal
  fails (FR-004a).
- Rule change mid-cycle applies from the next cycle only.
- Member loses phone: access restored without losing history.
- Receipt photo upload fails or is very large on a slow connection: the entry can still be saved
  without the photo; photos are shrunk on the phone before upload.
- Same transaction ID typed for two different members: rejected as duplicate (FR-017).
- Cash payment: no transaction ID required; a photo of a handwritten receipt may be attached.
- Treasurer records offline, then another treasurer records the same MoMo transaction online
  first: the queued entry is rejected on sync as a duplicate and shown to the treasurer (FR-022).
- Phone queues a payout offline but a contribution is still missing on the server: payout rejected
  on sync as blocked (FR-007b).
- Contribution recorded offline before the deadline but synced after the automatic fine: the
  fine is reversed automatically with the reason shown; both the recording time and sync time are
  visible in the register.
- A Luganda string is missing: the English text is shown instead (never a blank or a key name).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST sign in with their email address and a one-time code (no passwords).
  Phone/SMS sign-in is out of scope for v1.
- **FR-002**: A treasurer MUST be able to create a group and invite members, either by email
  address (the invite appears in the app once that person signs in with that email) or by a
  single-use invite link the treasurer can send on WhatsApp. Invites carry the role and expire
  after 14 days. No invite email is sent in v1.
- **FR-002a**: A savings group MUST have between 2 and 30 members (ACTIVE + EXITING); invites
  that would exceed 30 are rejected.
- **FR-002b**: During the pilot, only email addresses on an operator-maintained pilot list can
  create a savings group (spec release gate); anyone invited can join.
- **FR-003**: The group constitution MUST record contribution amount, frequency (weekly /
  fortnightly / monthly), deadline, late fine, exit rules text, welfare levy, signatory count
  (2–3), and payout order (manual or lottery with recorded seed).
- **FR-004**: Changes to the constitution MUST require a passed vote (FR-004a) and take effect
  from the next cycle; past versions stay viewable.
- **FR-004a**: Every vote (rule change, welfare payout, role change, invested percentage)
  MUST pass the moment yes votes exceed half of eligible members (ACTIVE + EXITING), fail the
  moment that is no longer reachable, and otherwise close as failed 7 days after opening. Members
  who do not vote count as "no". Each member votes once and cannot change their vote.
- **FR-005**: Every money movement MUST be an immutable entry (type, amount in whole UGX, member,
  cycle, recorded-by, timestamp); corrections are reversing entries with a reason.
- **FR-006**: All members MUST see the full register, pot totals, welfare balance, and
  unit-trust position for their group only.
- **FR-007**: At each cycle's deadline the system MUST automatically mark every member whose
  contributions for that cycle are short as late and record exactly one FINE entry (the
  configured amount, recorded by "system") per late member per cycle. A configured late fine of
  0 means no fines are recorded. A FINE is a charge the member owes, not money received; it
  enters the welfare fund only when paid (FR-017). A fine can be waived only by a treasurer
  reversal with a reason; paying the contribution late does not remove it.
- **FR-007a**: A member MUST count as paid for a cycle once their contributions for that cycle
  (including any invested share, FR-012, and any welfare cover) reach the contribution amount;
  partial amounts are allowed.
- **FR-007b**: A cycle's payout MUST be blocked until every member with contributions due that
  cycle is fully paid. The payout amount is the pot: contributions for the cycle minus the
  invested share. A member's shortfall MAY be covered from the welfare fund only via a passed
  welfare-payout vote (a "welfare cover"); the member then owes that cover, and their later
  payments repay it to the welfare fund (FR-017).
- **FR-008**: Welfare payouts (including welfare covers) MUST require a passed vote (FR-004a)
  before being recorded; no signatory approval is needed.
- **FR-009**: Unit-trust tracking MUST stay locked until one full rotation completes with all
  contributions recorded.
- **FR-010**: Unit-trust withdrawals MUST require approval by the configured number of distinct
  signatories before being recorded as executed.
- **FR-010a**: A group MUST have 1 or 2 treasurers, all with equal recording rights. A member
  MUST NOT hold both the treasurer and signatory roles. Unit-trust tracking therefore requires at
  least 1 treasurer plus the configured number of signatories (2–3) among active members. Roles
  can be assigned freely before the first cycle; afterwards only through a passed role-change
  vote.
- **FR-011**: The system MUST remind the group of a review every 3 months once unit-trust
  tracking is active.
- **FR-012**: Invested-percentage of contributions MUST stay locked until the group is 12 months
  old and MUST be set only by vote. Once set, that share of each contribution is recorded as a
  unit-trust deposit attributed to the member, in whole shillings, so that across a member's
  payments for a cycle the invested total equals the percentage of what they paid, rounded down.
- **FR-013**: Removed 2026-12-20 by the product owner: no CSV or print export; members share the cycle summary on WhatsApp (FR-019).
- **FR-014**: The system MUST NOT move money, hold funds, or connect to fund providers; it is a
  record only.
- **FR-015**: The system MUST NOT offer internal loans.
- **Out of scope for v1 (deferred)**: data-protection consent, data export/deletion on request,
  and PDPO registration. Release gate: v1 may only be used by pilot groups whose members have
  agreed off-app to their data being stored on Cloudflare outside Uganda; these items MUST be specified
  and built before wider launch.
- **FR-016**: Exiting a member MUST be settled by payout position: already paid out → status
  EXITING, contributions still due until rotation end; not yet paid out → slot removed,
  contributions refunded via a REFUND entry at rotation end. When the last payout of a rotation
  is recorded, EXITING members become EXITED and the register shows "refund due" for each member
  owed a refund until the treasurer records it.
- **FR-017**: Money a member pays in MUST be recorded as one payment (amount, payment method:
  Cash, MTN Mobile Money, Airtel Money or Bank; transaction ID; optional photo). For MTN Mobile
  Money and Airtel Money the transaction ID is REQUIRED; for Bank it is optional. The system
  splits each payment, in this order, into: this cycle's outstanding contribution → outstanding
  welfare levy → unpaid fines → unpaid welfare cover; any remainder is rejected as overpayment.
  All parts share the payment's method, transaction ID and photo. A transaction ID MUST be unique
  per group and method (reversed payments excluded). Reversing a payment reverses all its parts.
  Money paid out (payouts, refunds, welfare payouts) MUST also record a method and, for mobile
  money, a transaction ID.
- **FR-017a**: If a cash payment for the same member, cycle and amount was recorded by the other
  treasurer within the previous 10 minutes, the system MUST warn of a possible duplicate and save
  only if the treasurer confirms.
- **FR-018**: The treasurer MAY attach one photo (e.g. screenshot of the mobile money SMS or a
  receipt) to a payment when recording it; uploads larger than 1 MB are refused. Photos are visible only to members of that group,
  cannot be replaced or deleted afterwards (a correction is a reversal plus a new entry), and are
  reduced to at most ~300 KB on the phone before upload.
- **FR-019**: Any member MUST be able to share a text summary of the current cycle and balances to
  WhatsApp in one tap. The summary MUST NOT include transaction IDs or photos.
- **FR-020**: The app MUST be available in English and Luganda. Each user picks their language
  (default English) and the choice is remembered across devices. All UI text, sign-in screens,
  validation and error messages, and WhatsApp summaries follow the chosen language; user-entered
  text (names, reasons) is shown as entered.
- **FR-021**: Amounts MUST be shown as whole UGX with thousands separators (e.g. "UGX 50,000")
  in both languages; dates in Africa/Kampala time.
- **FR-022**: The treasurer MUST be able to record payments and other entries (with photos) and
  reverse them while offline.
  Queued entries MUST be visibly marked "not yet synced", survive closing the app or restarting
  the phone, and send automatically when a connection returns. All server checks (role, duplicate
  transaction ID, overpayment, payout block) run on sync; an entry rejected on sync MUST be shown
  to the treasurer with the reason and never silently dropped. Members MUST be able to view the
  last-loaded register offline.
- **FR-023**: The register MUST offer a one-tap "Paid in full" action per member that pre-fills the
  amount owed and the treasurer's last-used payment method, leaving only the transaction ID (if
  any) to type.

### Key Entities

- **Savings Group**: name, created date, current phase, current constitution version.
- **Invite**: savings group, email (optional), role, single-use link, status, expiry.
- **Payment**: one amount paid in by a member, split into ledger entries (FR-017).
- **Constitution (version)**: the rule set in FR-003, version number, effective-from cycle.
- **Membership**: user ↔ group, role (member, treasurer (max 2 per group) or signatory), payout position, status (ACTIVE / EXITING / EXITED).
- **Cycle**: number, due date, recipient, status (open / complete).
- **Ledger Entry**: type (contribution, levy, fine (charge), fine payment, welfare cover, cover
  repayment, payout, welfare payout, ut-deposit, ut-withdrawal, ut-valuation, refund, reversal),
  amount, member, cycle, payment it belongs to, reason, payment method, transaction ID, receipt
  photo, recorded-by, recorded-at (device) and synced-at (server).
- **User Profile**: display name, preferred language (English / Luganda).
- **Proposal / Vote**: what is proposed (rule change, role change, welfare payout, invested %), votes per
  member, outcome.
- **Withdrawal Approval**: signatory approvals for a unit-trust withdrawal.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A treasurer records a cycle's contributions for 12 members in under 5 minutes.
- **SC-002**: For any group, pot + welfare + unit-trust balances reconcile to the sum of ledger
  entries 100% of the time.
- **SC-003**: Every member can see a new entry within 1 minute of it being recorded.
- **SC-004**: Zero unit-trust withdrawals recorded without the required signatory approvals.
- **SC-005**: A group completes a full 10-member rotation using only the app (no paper book).
- **SC-006**: 100% of mobile money entries carry a transaction ID; zero duplicate transaction IDs
  within a group.
- **SC-007** *(deferred until Luganda translation is supplied by the product owner)*: A member who
  reads only Luganda can complete sign-in, view the register and share to WhatsApp without help.
- **SC-008**: 100% of entries recorded offline are either synced or shown as rejected with a
  reason within 1 minute of the app being open with a connection; none are lost.

## Assumptions

- Users have smartphones with intermittent internet; a mobile-friendly web app is enough for v1.
- Money changes hands outside the app (cash / mobile money / bank); the app is the register.
- The group chooses its own unit-trust provider; the app stores the fund name and statement
  values entered by the treasurer (no provider integration).
- Simple majority = more than half of eligible members (not of votes cast); see FR-004a.
- Luganda translations will be supplied later by the product owner. Until then, choosing Luganda
  shows English text wherever a Luganda translation is missing.
- The app does not verify transaction IDs with MTN or Airtel; members check them against their
  own SMS receipts.
- Every member has an email address they can receive codes on.
