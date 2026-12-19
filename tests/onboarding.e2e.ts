// US1 onboarding on a phone-sized screen: a treasurer signs in and creates a group, invites by link,
// and a new member signs in (surviving a tab reload mid-sign-in) and joins. Two codes per run:
// the sign-in limit is 3 a minute, so wait a minute between runs.
import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { codeFor, pilotEmail } from './support/local'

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

  const treasurer = pilotEmail()
  const member = `e2e-${Date.now()}@example.test`
  const group = `E2E group ${Date.now()}`

  // Treasurer: sign in, create the group, make an invite link.
  await app.open('/')
  await requestCode(treasurer)
  await enterCode(treasurer)
  await expect(screen.getByRole('heading', 'My groups')).toBeVisible()

  await screen.getByRole('button', 'Create a group').tap()
  await screen.getByLabel('Group name').fill(group)
  await screen.getByLabel('Your name (shown to members)').fill('Treasurer T')
  await screen.getByLabel('Contribution (UGX)').fill('50000')
  await screen.getByRole('button', 'Save').tap()
  await expect(screen.getByRole('heading', 'Settings')).toBeVisible()
  await screen.getByLabel('How to pay').fill('MTN Mobile Money: 0772 000 000')
  await screen.getByRole('button', 'Save').tap()
  await expect(screen.getByText('Saved')).toBeVisible()
  await screen.getByLabel('New member guide').fill('# Our guide\n\nWelcome to our group.')
  await screen.getByRole('button', { name: 'Save the guide' }).tap()
  await expect(screen.getByText('Guide saved')).toBeVisible()

  await screen.getByRole('button', 'Invite a member').tap()
  const link = new URL((await browser.locator('code').textContent()) ?? '')
  expect(link.pathname).toMatch(/^\/join\//)
  await screen.getByRole('button', 'Sign out').tap()

  // New member: open the link, start signing in, lose the tab (reload), finish, join.
  await app.open(link.pathname + link.search)
  await requestCode(member)
  await browser.reload()
  await expect(screen.getByText(`We sent a 6-digit code to ${member}`, { exact: false })).toBeVisible()
  await enterCode(member)

  await expect(screen.getByRole('heading', 'Join a savings group')).toBeVisible()
  await screen.getByLabel('Your name (shown to members)').fill('Member M')
  await screen.getByRole('button', 'Join group').tap()
  await expect(screen.getByRole('heading', group)).toBeVisible()
})
