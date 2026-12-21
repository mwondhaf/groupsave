# GroupSave

**A shared record book for merry-go-round savings groups, on everyone's phone.**

GroupSave replaces the paper book and the WhatsApp note. The treasurer records who paid, who owes and who collects. Every member sees the same records, at any time.

GroupSave **keeps records only**. It never holds, sends or moves money. Members still pay the way they always have: cash, mobile money or bank.

**Open the app:** <https://groupsave.boxkubox.workers.dev>

<p align="center"><img src="docs/screenshots/03-register.png" width="240" alt="The Register page: the current cycle, pot, welfare fund and who has paid"> &nbsp; <img src="docs/screenshots/05-statement.png" width="240" alt="A member statement: saved so far, owed now and payout"> &nbsp; <img src="docs/screenshots/06-savings.png" width="240" alt="Savings and loans: the pool, outstanding loans and your savings"></p>

---

## Contents

- [What GroupSave does](#what-groupsave-does)
- [Words used in the app](#words-used-in-the-app)
- [Getting started](#getting-started)
- [For treasurers: setting up a group](#for-treasurers-setting-up-a-group)
- [For treasurers: running each cycle](#for-treasurers-running-each-cycle)
- [For members: everyday use](#for-members-everyday-use)
- [The welfare fund](#the-welfare-fund)
- [Votes](#votes)
- [Savings and loans](#savings-and-loans)
- [Unit trusts](#unit-trusts)
- [Joining, leaving and coming back](#joining-leaving-and-coming-back)
- [Members without a smartphone](#members-without-a-smartphone)
- [Using the app without internet](#using-the-app-without-internet)
- [Questions and answers](#questions-and-answers)
- [For developers](#for-developers)

---

## What GroupSave does

In a merry-go-round group, everyone pays the same amount each cycle and one member takes the whole pot. Over one round, everyone gets a turn.

**Example:** 10 members each pay UGX 50,000 a month. Each month one member collects UGX 500,000. After 10 months, everyone has paid in UGX 500,000 and collected UGX 500,000 once.

With GroupSave, your group can:

- **Record every payment**, including cash, MTN Mobile Money, Airtel Money and bank transfers, with a photo of the receipt if you have one.
- **Show who has paid and who still owes** in each cycle.
- **Add late fines** automatically when someone misses the deadline.
- **Keep a welfare fund** for emergencies, separate from the pot.
- **Vote** on welfare payouts, rule changes and roles.
- **Run a savings pool** that lends to members, with interest shared among savers.
- **Track a unit-trust investment**, with withdrawals approved by more than one person.
- **Share a summary on WhatsApp** and send payment reminders.
- **Work without internet.** Payments recorded offline are sent when the connection comes back.

Groups can have **2 to 30 members**. Amounts can be shown in UGX, KES, SAR, AED, USD, KWD or JOD. The app is in English, and Luganda is being added.

## Words used in the app

| Word | What it means |
|---|---|
| **Contribution** | The fixed amount each member pays every cycle. |
| **Cycle** | One payment period (a day, week, two weeks or month). One member collects at the end of each cycle. |
| **Round** | All the cycles it takes for every member to collect once. |
| **Pot** | All the contributions for one cycle. One member takes it. |
| **Payout order** | The order in which members collect. The group can agree on it or let a lottery decide. |
| **Deadline** | The number of days after a cycle starts by which everyone must pay. |
| **Late fine** | An extra charge for a member who has not paid in full by the deadline. |
| **Welfare levy** | A small extra amount each cycle that goes into the welfare fund. |
| **Welfare fund** | The group's emergency money. Members vote before it is used. |
| **Treasurer** | The member (or two members) who record payments and run the group in the app. |
| **Signatory** | One of 2 or 3 members who must approve unit-trust withdrawals. A treasurer cannot be a signatory. |
| **Reversal** | How mistakes are fixed. Nothing is ever deleted: a reversal cancels the wrong entry and gives the reason. |

---

## Getting started

You don't need to install anything, and there are no passwords.

1. **Open the app** on your phone: <https://groupsave.boxkubox.workers.dev>. If you were sent an invite link, open that instead.
2. **Enter your email address** and tap **Send code**.
3. **Check your email** for a 6-digit code. It works for 5 minutes.
4. **Type the code** and tap **Sign in**.
5. **Enter your name** as your group knows you.

<p align="center"><img src="docs/screenshots/01-sign-in.png" width="280" alt="Signing in with your email"></p>

**Tip: add it to your home screen.** To open GroupSave like any other app:
- **Android (Chrome):** tap the ⋮ menu, then **Add to Home screen** or **Install app**.
- **iPhone (Safari):** tap the Share button, then **Add to Home Screen**.

### Finding your way around

Once you are in a group, the bar at the bottom of the screen has four buttons:

| Button | What you find there |
|---|---|
| **Register** | The group's home page: the current cycle, the pot, who has paid, who owes, and the payment list. |
| **Savings** | The savings pool and loans. |
| **Welfare** | The welfare fund and the unit trust. |
| **More** | Votes, History (charts and a "who paid when" grid), Rules, the New member guide, and Settings (treasurers only). |

The **grid icon** (four small squares) at the top left opens **My groups**, which lists all your groups. Treasurers also get a ⚙ **Settings** button at the top right.

<p align="center"><img src="docs/screenshots/11-more.png" width="280" alt="The More menu: Votes, History, Rules, Settings and the New member guide"></p>

---

## For treasurers: setting up a group

### 1. Create the group

On **My groups**, tap **Create a group** and fill in:

| Field | Example | Notes |
|---|---|---|
| Group name | *Kampala Friends Savings* | Members see this name. You can change it later. |
| Your name | *Sarah N.* | How members will see you. |
| Currency | UGX | You can't change it once payments are recorded. |
| Contribution | 50,000 | What each member pays every cycle. |
| How often | Monthly | Daily, weekly, every two weeks or monthly. |
| Deadline | 7 | Days after the cycle starts. |
| Late fine | 5,000 | Use 0 for no fines. |
| Welfare levy | 5,000 | The extra amount each cycle for the welfare fund. Use 0 if you don't want a welfare fund. |
| Signatories | 2 | How many signatories must approve a unit-trust withdrawal (2 or 3). |
| Exit rules | | What happens when a member leaves. |

You become the group's first **treasurer**.

<p align="center"><img src="docs/screenshots/02-create-group.png" width="280" alt="The Create a group form"></p>

### 2. Add how-to-pay instructions

Go to **Settings → Payments** and write how members should pay, for example:

```
MTN Mobile Money: 0772 000 000 (Sarah N.)
Airtel Money: 0752 000 000 (Sarah N.)
Send the transaction ID in the group chat.
```

Members see these instructions on the Register page (the wallet icon) and in the WhatsApp summary.

### 3. Invite members

Go to **Settings → Members**:

- **Invite a member with the app:** enter their email, or leave it empty to make a one-time link that anyone can use. Tap **Send on WhatsApp** or **Copy** to share it.
- **Add a member without the app:** for members with no smartphone or email. See [Members without a smartphone](#members-without-a-smartphone).

When someone opens the link and signs in, they join the group. A member invited by email also sees the invitation under **Invitations for you** the next time they sign in.

<p align="center"><img src="docs/screenshots/09-settings-members.png" width="280" alt="Settings, Members tab: add a member without the app or invite one with the app"></p>

### 4. Set roles

In **Settings → Members**, choose who does what **before the first cycle starts**:

- **Treasurers:** 1 or 2. Both can record payments.
- **Signatories:** 2 or 3, and never a treasurer. They approve unit-trust withdrawals.

After the first cycle starts, changing a role needs a members' vote.

### 5. Set the payout order and start

In **Settings → Payouts**, draw the payout order. The app runs a lottery, and the result is shown to everyone. **Drawing the order starts the first cycle.**

<p align="center"><img src="docs/screenshots/10-settings-payouts.png" width="280" alt="Settings, Payouts tab: the payout order and swapping turns"></p>

Before the first cycle starts, you can still edit the rules in **Settings → Group**. Afterwards, rule changes need a members' vote and apply from the next cycle.

### 6. Share the new member guide

GroupSave has a plain-language guide that explains how the group works. Treasurers can edit it in **Settings**. Members find it under **More → New member guide**, and you can send its link on WhatsApp.

---

## For treasurers: running each cycle

### Record a payment

On **Register**, tap **Record payment**, then:

1. Choose the **member**.
2. Enter the **amount**. **Paid in full** fills in exactly what the member owes.
3. Choose how they **paid**: Cash, MTN Mobile Money, Airtel Money or Bank.
4. For mobile money, enter the **transaction ID**. You can add a **photo of the receipt** or SMS (up to 1 MB).
5. Save.

The app splits each payment by itself: the contribution comes first, then the welfare levy, then any fines.

- **Paying in parts is fine.** A member counts as paid once their payments add up to what they owe.
- **The app won't take more than a member owes**, and it won't accept the same transaction ID twice.
- **If both treasurers record the same cash payment** within 10 minutes, the app asks whether it is a duplicate before saving it.

<p align="center"><img src="docs/screenshots/04-record-payment.png" width="280" alt="Recording an MTN Mobile Money payment with its transaction ID"></p>

### Fix a mistake

Nothing is ever deleted. To fix a wrong entry, tap it, choose **Reverse**, and give a reason. Everyone can see the reversal and why it was made.

### Late fines

When the deadline passes, the app adds one late fine to each member who hasn't paid in full. Fines go to the welfare fund once they are paid. A fine can only be removed by a reversal with a reason.

### Remind and share

- **Send payment reminder** sends a polite WhatsApp message to a member who owes.
- **Share to WhatsApp** posts a summary of the cycle to the group chat: who has paid ✅, who owes ❌, the pot and the welfare fund. Transaction IDs are never included.

### Pay out the pot

Once everyone has paid, tap **Record payout**. The cycle closes and the next one opens.

- **The member collecting this cycle doesn't have to pay first.** Choose **Take from their payout**, and the app hands over the pot minus their own dues.
- **Someone can't pay?** The payout waits until everyone has paid, or until the welfare fund covers the missing amount after a vote. See [The welfare fund](#the-welfare-fund).
- **An emergency?** Tap **Ask members to approve** to pay out what has been collected so far. More than half of the members must vote yes.

### Swap turns

Two members who haven't collected yet can agree to swap turns. Record the swap in **Settings → Payouts**.

### End of the round

When everyone has collected once, the round is finished. In **Settings → Payouts**, choose **Start with the same order** or **Start with a new lottery draw**.

---

## For members: everyday use

- **See what's happening:** **Register** shows the current cycle, who collects, the deadline, the pot, and who has paid or still owes.
- **See your own record:** tap **Your statement** to see what you have paid, what you owe now, and when your turn to collect is.
- **Know how to pay:** tap the wallet icon on Register to see the treasurer's payment instructions.
- **Check the history:** **More → History** has month-by-month charts, a grid of who paid when, and every past cycle.
- **Read the rules:** **More → Rules**.
- **Vote:** **More → Votes**. A number on the button tells you when a vote is open.

Only treasurers record payments. Once you have paid, tell your treasurer, or send them the mobile money transaction ID.

<p align="center"><img src="docs/screenshots/05-statement.png" width="260" alt="Your statement"> &nbsp; <img src="docs/screenshots/13-history.png" width="260" alt="History: month-by-month charts and who paid when"></p>

---

## The welfare fund

The welfare fund is the group's emergency money. It is kept apart from the pot. It grows from the **welfare levy** each cycle and from **late fines**.

The welfare fund can only be used after a vote that passes:

- **Emergency support** for a member in a crisis, such as illness or a funeral.
- **Welfare cover:** the fund pays a member's missing contribution so the payout can go ahead. That member then repays the fund from their next payments.

Open **Welfare** to see the balance, the covers being repaid, and every movement of money in and out.

<p align="center"><img src="docs/screenshots/08-welfare.png" width="280" alt="The welfare fund: balance and money in and out"></p>

---

## Votes

These need a vote:

- Welfare payouts and welfare cover
- Rule changes (they apply from the next cycle)
- Role changes
- Paying out a cycle early, in an emergency
- Investing a share of each contribution (available once the group is 12 months old)

How a vote works:

- Any member can start one under **More → Votes → New proposal**.
- A vote **passes as soon as more than half of all members** vote yes.
- It **fails** as soon as passing becomes impossible, or after **7 days**.
- **Not voting counts as no.**
- Members who joined after a vote started can't vote on it.

<p align="center"><img src="docs/screenshots/12-votes.png" width="280" alt="An open welfare-payout vote, with buttons to record votes for members without the app"></p>

---

## Savings and loans

Apart from the merry-go-round, members can save in the group's **savings pool** and borrow from it.

**Saving.** Under **Savings**, the treasurer records your deposits and withdrawals. You can withdraw any savings you haven't pledged to a loan. You can also move your savings to pay your contribution.

**Borrowing.** To get a loan from the pool:

1. The borrower needs their **own float**: savings of at least **10% of the loan**.
2. **Seconders** pledge their own savings to cover the rest, and each must approve.
3. Once the loan is fully seconded, the treasurer records **Give loan**.

**Repaying.** The borrower pays **simple monthly interest**. They can pay principal and interest together, or interest only with the principal at the end. The interest is **shared among savers** according to how much each has saved.

**If a loan isn't repaid.** The treasurer can mark it in default. The unpaid amount is taken from the borrower's float first, then from the seconders' pledged savings.

<p align="center"><img src="docs/screenshots/06-savings.png" width="260" alt="Savings: the pool, your savings and what you can withdraw"> &nbsp; <img src="docs/screenshots/07-loans.png" width="260" alt="An active loan with its interest, outstanding amount and seconder"></p>

---

## Unit trusts

After **one full round**, the group can put spare welfare money into a **unit trust**: a fund run by a company licensed by Uganda's Capital Markets Authority.

- Under **Welfare → Unit trust**, the treasurer records deposits and the value from each statement. The app reminds you to update the value every quarter.
- **Withdrawals need 2 or 3 signatories to approve**, never one person alone. Treasurers can't approve.
- A member can choose to **invest their payout** in the unit trust instead of taking the pot.
- **Returns are not guaranteed.** The app only records what the group does.

---

## Joining, leaving and coming back

- **Joining after the round has started:** a new member can join after a payout. They pay from the cycle that is open and collect at the end of the round.
- **Leaving after you've collected:** you keep paying until the round ends.
- **Leaving before you've collected:** your turn is removed, you stop paying, and your payments are refunded at the end of the round.
- **Coming back:** a treasurer can readmit you, and you start again at the next round.

To record a member leaving, the treasurer opens the member's menu on Register and taps **Member leaves**.

---

## Members without a smartphone

Not everyone has a smartphone or an email address. They can still take part:

1. The treasurer adds them in **Settings → Members → Add a member without the app**, with their name and, if they want, a phone number.
2. The treasurer records their payments like anyone else's.
3. When they tell the treasurer how they vote, or whether they'll second a loan, the treasurer records it for them.

They are marked **No app** in the member list.

---

## Using the app without internet

Treasurers can record payments with no connection, for example at a meeting in an area with poor signal.

- A bar at the top shows when you are **offline**, and when the information was last updated.
- Payments and photos recorded offline are marked **Not yet synced**. They send by themselves when the connection returns.
- All checks run when the payments sync. If one is refused, for example because of a duplicate transaction ID, it is marked **Rejected** and shows the reason.
- Signing in and voting need a connection.

---

## Questions and answers

**Does GroupSave hold our money?**
No. It is only a record book. Money moves the way it always has: cash, mobile money or bank.

**Who can see our group's records?**
Only the members of your group, after they sign in.

**I didn't get my sign-in code.**
Check your spam folder, and make sure you typed your email correctly. Codes expire after 5 minutes. Tap **Use another email** to try again, and wait a minute before asking for a new code.

**I'm in more than one group.**
They are all listed on **My groups**. Tap one to open it.

**Someone recorded the wrong amount.**
Ask the treasurer to **Reverse** the entry, with a reason, and record it again. Nothing is ever deleted, so the record stays honest.

**Can the treasurer change the rules alone?**
Only before the first cycle starts. After that, every rule change needs more than half of the members to vote yes.

**Can we change the language?**
Yes. Use the **EN / LG** picker at the top of the screen. Luganda is being added, and any screen not yet translated shows in English.

> **Privacy note:** group data is stored by a cloud provider outside Uganda. Before using GroupSave beyond a pilot group, make sure your group is comfortable with this under Uganda's Data Protection and Privacy Act.

---

## For developers

GroupSave is a [TanStack Start](https://tanstack.com/start) app (React) running on **Cloudflare Workers**:

- **D1** (SQLite) for the database
- **R2** for receipt photos
- A **cron trigger** every 15 minutes, for late fines and closing votes
- **Better Auth** for email one-time-code sign-in, with emails sent through **Resend**
- A **service worker** and an outbox, so the app works offline

The feature spec, data model and design decisions are in [`specs/001-group-savings-register`](specs/001-group-savings-register).

### Run it locally

You need Node 22+ and a Cloudflare account (`npx wrangler login`).

```bash
npm install
cp .dev.vars.example .dev.vars   # set BETTER_AUTH_SECRET (openssl rand -base64 32)
npm run dev                      # applies local D1 migrations, then serves http://localhost:5173
```

Locally, leave `RESEND_API_KEY` empty. Sign-in codes are then printed in the dev server log instead of being emailed.

### Tests

```bash
npm test             # unit tests (Vitest): rules, offline outbox, sharing, i18n, D1 constraints
npm run typecheck
npm run e2e          # browser test: sign in, create a group, invite, join
```

To run the cron job locally, for fines and vote closing:

```bash
curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=*/15+*+*+*+*"
```

### Deploy

First time only:

```bash
npx wrangler d1 create groupsave                 # put the database_id into wrangler.jsonc
npx wrangler r2 bucket create groupsave-receipts
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put RESEND_API_KEY
```

Then, every time you deploy:

```bash
npx wrangler d1 migrations apply groupsave --remote
npm run deploy
```

Set `BETTER_AUTH_URL` and `EMAIL_FROM` in [`wrangler.jsonc`](wrangler.jsonc) to your own domain and a verified sending address.
