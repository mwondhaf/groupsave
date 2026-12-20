// US1 onboarding plus the treasurer flows on a phone-sized screen: create a group, rename it, add
// members without the app, invite by link, draw and swap turns, readmit a member, record a full
// cycle, start the next round from Settings, and let a new member join. Two codes per run: the
// sign-in limit is 3 a minute, so wait a minute between runs.
import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { codeFor, testEmail } from './support/local'

test('a treasurer creates a group and a new member joins from the invite link', async ({ app, screen, browser }) => {
  async function requestCode(email: string) {
    await screen.getByLabel('Email').fill(email)
    await screen.getByRole('button', 'Send code').tap()
    await expect(screen.getByText(`We sent a 6-digit code to ${email}`, { exact: false })).toBeVisible()
  }
  async function enterCode(email: string) {
    await screen.getByLabel('Code').fill(await codeFor(email))
    await screen.getByRole('button', 'Sign in').tap()
  }
  async function addMember(name: string, phone?: string) {
    await screen.getByLabel('Name').fill(name)
    if (phone) await screen.getByLabel('Phone (optional)').fill(phone)
    await screen.getByRole('button', { name: 'Add member' }).tap()
    await expect(screen.getByText(name)).toBeVisible()
  }

  const treasurer = testEmail()
  const member = `e2e-${Date.now()}@example.test`
  const group = `E2E group ${Date.now()}`
  const renamed = `${group} renamed`

  // Treasurer: sign in, create the group, make an invite link.
  await app.open('/')
  await requestCode(treasurer)
  await enterCode(treasurer)
  await expect(screen.getByRole('heading', 'My groups')).toBeVisible()

  await screen.getByRole('button', { name: 'Create a group' }).tap()
  await screen.getByLabel('Group name').fill(group)
  await screen.getByLabel('Your name (shown to members)').fill('Treasurer T')
  await screen.getByLabel('Contribution (UGX)').fill('50000')
  await screen.getByRole('button', 'Save').tap()
  await expect(screen.getByRole('heading', 'Settings')).toBeVisible()
  await screen.getByLabel('Group name').fill(renamed)
  await screen.getByRole('button', { name: 'Save name' }).tap()
  await expect(screen.getByText('Name saved')).toBeVisible()
  await screen.getByLabel('Exit rules').fill('Save monthly.')
  await screen.getByRole('button', { name: 'Save rules' }).tap()
  await expect(screen.getByText('Rules saved')).toBeVisible()
  await screen.getByRole('tab', { name: 'Payments' }).tap()
  await screen.getByLabel('How to pay').fill('MTN Mobile Money: 0772 000 000')
  await screen.getByRole('button', { name: 'Save' }).tap()
  await expect(screen.getByText('Saved')).toBeVisible()
  await screen.getByLabel('New member guide').fill('# Our guide\n\nWelcome to our group.')
  await screen.getByRole('button', { name: 'Save the guide' }).tap()
  await expect(screen.getByText('Guide saved')).toBeVisible()

  // Add a member without the app, draw the payout order, then add someone who waits for the next round.
  await screen.getByRole('tab', { name: 'Members' }).tap()
  await addMember('Member A', '0772000001')
  await screen.getByRole('tab', { name: 'Payouts' }).tap()
  await screen.getByRole('button', { name: 'Draw payout order (lottery)' }).tap()
  await expect(screen.getByText('Payout order')).toBeVisible()
  await screen.getByRole('tab', { name: 'Members' }).tap()
  await addMember('Leaver L')
  await expect(screen.getByRole('button', { name: /Leaver L.*Joins next rotation/ })).toBeVisible()

  // Swap the two upcoming turns in the order.
  await screen.getByRole('tab', { name: 'Payouts' }).tap()
  const orderBefore = await screen.getByRole('list', { name: 'Payout order' }).textContent()
  await screen.getByLabel('Swap').selectOption({ label: 'Member A' })
  await screen.getByLabel('with').selectOption({ label: 'Treasurer T' })
  await screen.getByRole('button', { name: 'Swap turns' }).tap()
  await expect.poll(() => screen.getByRole('list', { name: 'Payout order' }).textContent(), { timeout: 10_000 }).not.toBe(orderBefore)

  // Register: a member leaves and is readmitted for the next round (without a refund due).
  await screen.getByRole('link', { name: 'Register' }).tap()
  await expect(screen.getByRole('heading', { name: renamed })).toBeVisible()
  await screen.getByRole('button', { name: 'Actions for Leaver L' }).tap()
  await screen.getByRole('menu', { name: 'Actions for Leaver L' }).getByRole('menuitem', { name: 'Member leaves', exact: true }).tap()
  await screen.getByRole('button', { name: 'Yes' }).tap()
  await expect(screen.getByText('Left', { exact: true })).toBeVisible()
  await screen.getByRole('button', { name: 'Actions for Leaver L' }).tap()
  await screen.getByRole('menu', { name: 'Actions for Leaver L' }).getByRole('menuitem', { name: 'Readmit', exact: true }).tap()
  await screen.getByRole('button', { name: 'Readmit' }).tap()
  await expect(screen.getByText('Joins next rotation')).toBeVisible()

  // Both active members pay every cycle; after the last payout of the round the group waits.
  for (const cycle of [1, 2]) {
    for (const name of ['Treasurer T', 'Member A']) {
      await screen.getByRole('button', { name: `Actions for ${name}` }).tap()
      await screen.getByRole('menu', { name: `Actions for ${name}` }).getByRole('menuitem', { name: 'Record payment', exact: true }).tap()
      await screen.getByRole('button', { name: 'Save' }).tap()
      await expect(screen.getByRole('button', { name: `Actions for ${name}` })).toBeVisible()
    }
    const payout = screen.getByRole('button', { name: 'Record payout of UGX 100,000' })
    await expect(payout).toBeVisible()
    if (cycle === 1) {
      await screen.getByLabel('Paid by').selectOption({ label: 'MTN Mobile Money' })
      await screen.getByLabel('Transaction ID').fill('MP2601011234')
    }
    await payout.tap()
    if (cycle === 1) {
      await screen.getByRole('button', { name: /Payments/ }).tap()
      await expect(screen.getByText(/MTN Mobile Money · MP2601011234/)).toBeVisible()
    }
    if (cycle === 2) await expect(screen.getByText('Round 1 is finished', { exact: false })).toBeVisible()
  }

  // Treasurer starts round 2 (cycle 3) with the same order; Welfare and unit trust are tabs.
  await screen.getByRole('link', { name: 'Settings' }).tap()
  await expect(screen.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await screen.getByRole('tab', { name: 'Payouts' }).tap()
  await screen.getByRole('button', { name: 'Start with the same order' }).tap()
  await screen.getByRole('link', { name: 'Register' }).tap()
  await expect(screen.getByText('Cycle 3 · receives:', { exact: false })).toBeVisible()
  await screen.getByRole('link', { name: 'Welfare' }).tap()
  await expect(screen.getByRole('heading', { name: 'Welfare fund' })).toBeVisible()
  await screen.getByRole('tab', { name: 'Unit trust' }).tap()
  await expect(screen.getByRole('heading', { name: 'Unit trust' })).toBeVisible()

  // Savings and loans: record a deposit straight from Home, a second deposit, a loan seconded by Member A, given, then an interest-only payment.
  await screen.getByRole('link', { name: 'Register' }).tap()
  await screen.getByRole('button', { name: 'Record deposit' }).tap()
  await screen.getByLabel('Member').selectOption({ label: 'Treasurer T' })
  await screen.getByLabel('Amount (UGX)').fill('100000')
  await screen.getByRole('button', { name: 'Save' }).tap()
  await expect(screen.getByText('Available in pool')).toBeVisible()
  await screen.getByRole('button', { name: 'Record deposit' }).tap()
  await screen.getByLabel('Member').selectOption({ label: 'Member A' })
  await screen.getByLabel('Amount (UGX)').fill('100000')
  await screen.getByRole('button', { name: 'Save' }).tap()
  await expect(screen.getByText('UGX 200,000')).toBeVisible()
  await screen.getByRole('tab', { name: 'Loans' }).tap()
  await screen.getByLabel('Loan amount (UGX)').fill('100000')
  await screen.getByLabel('Term (months)').fill('6')
  await screen.getByLabel('Monthly interest (%)').fill('5')
  await screen.getByRole('checkbox', { name: 'Pay interest only; principal at the end' }).tap()
  await screen.getByRole('checkbox', { name: 'Seconder Member A' }).tap()
  await screen.getByLabel('Pledge from Member A').fill('90000')
  await screen.getByRole('button', { name: 'Send for seconding' }).tap()
  await expect(screen.getByText('Waiting for seconders')).toBeVisible()
  await screen.getByRole('button', { name: 'Second', exact: true }).tap()
  await expect(screen.getByText('Ready to give')).toBeVisible()
  await screen.getByRole('button', { name: 'Give loan' }).tap()
  await screen.getByRole('button', { name: 'Give loan' }).tap()
  await expect(screen.getByText('Outstanding UGX 130,000')).toBeVisible()
  await screen.getByRole('button', { name: 'Record payment' }).tap()
  await screen.getByRole('button', { name: 'Record payment' }).tap()
  await expect(screen.getByText('Outstanding UGX 125,000')).toBeVisible()
  await expect(screen.getByText('Interest paid UGX 5,000')).toBeVisible()
  await screen.getByRole('tab', { name: 'Savings', exact: true }).tap()
  await expect(screen.getByText('Your interest earned')).toBeVisible()
  await screen.getByRole('button', { name: 'Savings & loan activity' }).tap()
  await expect(screen.getByRole('button', { name: 'All time' })).toBeVisible()

  // The owner can move their own savings to their contribution.
  await screen.getByRole('link', { name: 'Register' }).tap()
  await screen.getByRole('button', { name: 'Use UGX 50,000 from savings' }).tap()
  await expect(screen.getByText('Paid in full')).toBeVisible()

  await screen.getByRole('link', { name: 'Settings' }).tap()
  await screen.getByRole('tab', { name: 'Members' }).tap()
  await screen.getByRole('button', { name: 'Invite a member' }).tap()
  const link = new URL((await browser.locator('code').textContent()) ?? '')
  expect(link.pathname).toMatch(/^\/join\//)
  await screen.getByRole('button', { name: 'Sign out' }).tap()

  // New member: open the link, start signing in, lose the tab (reload), finish, join.
  await app.open(link.pathname + link.search)
  await requestCode(member)
  await browser.reload()
  await expect(screen.getByText(`We sent a 6-digit code to ${member}`, { exact: false })).toBeVisible()
  await enterCode(member)

  await expect(screen.getByRole('heading', { name: 'Join a savings group' })).toBeVisible()
  await screen.getByLabel('Your name (shown to members)').fill('Member M')
  await screen.getByRole('button', { name: 'Join group' }).tap()
  await expect(screen.getByRole('heading', { name: renamed })).toBeVisible()
})
