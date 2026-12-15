import {
  doctorRead,
  FIRST_DAY,
  firstDayCard,
  missingOnly,
  seedAgent,
  serveDoctor,
  serveNoAgents,
  setupButton,
  setupList,
} from './support/doctor.js'
import { expect, test } from './support/fixtures.js'
import { reachStatusItem } from './support/frame.js'
import { expectReach } from './support/reach-check.js'

test.describe('a brand-new install', () => {
  test('Home lists only what is missing on a card, and each line opens its page', async ({ page }) => {
    await serveNoAgents(page)
    await serveDoctor(page, () => FIRST_DAY)
    await page.goto('/#home')
    const card = firstDayCard(page)
    await expect(card.getByRole('listitem')).toHaveCount(3)
    await expect(card).toContainText('Sandbox')
    await expect(card).toContainText('no device takes push notifications')
    await expect(card).not.toContainText('backups off')
    await expect(card).not.toContainText('no public hostname')
    await expect(setupButton(page)).toHaveCount(0)

    await card.getByRole('button', { name: 'Notifications for Push' }).click()
    await expect(page).toHaveURL(/#settings\/notifications$/)

    await page.goto('/#home')
    await firstDayCard(page).getByRole('button', { name: 'Details for Sandbox' }).click()
    const doctor = page.getByRole('dialog', { name: 'Doctor' })
    const sandbox = doctor.getByRole('region', { name: 'Sandbox' })
    await expect(sandbox).toContainText('bwrap cannot create user namespaces')
    await expect(sandbox).toContainText('Fix: sudo sysctl kernel.userns=1')
    await expect(doctor.getByRole('region', { name: 'Runtime' })).toContainText('node 24.11.0')
    await expect(doctor.getByRole('region', { name: 'Backups' })).toContainText('backups off')
  })

  test('a dismissed card stays away until something new is missing', async ({ page }) => {
    await serveNoAgents(page)
    let report = missingOnly(['push'])
    await serveDoctor(page, () => report)
    await page.goto('/#home')
    await firstDayCard(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(firstDayCard(page)).toHaveCount(0)
    const read = doctorRead(page)
    await page.reload()
    await read
    await expect(page.getByTestId('home-graph')).toBeVisible()
    await expect(firstDayCard(page)).toHaveCount(0)

    report = missingOnly(['push', 'first-agent'])
    await page.reload()
    await expect(firstDayCard(page).getByRole('listitem')).toHaveCount(2)
    await expect(firstDayCard(page)).toContainText('First agent')
  })
})

test.describe('an install with agents', () => {
  test.beforeAll(seedAgent)

  test('Home keeps what is missing behind a caution button, and each line opens its page', async ({ page }) => {
    await serveDoctor(page, () => missingOnly(['section-sandbox', 'push']))
    await page.goto('/#home')
    const button = setupButton(page)
    await expect(button).toHaveAccessibleName('Still to set up: 2 items')
    await expect(button).toHaveText('2')
    await expect(firstDayCard(page)).toHaveCount(0)
    await expect(setupList(page)).toHaveCount(0)

    await button.click()
    const list = setupList(page)
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expect(list).toContainText('Sandbox')
    await expect(list).toContainText('no device takes push notifications')
    await expectReach(page, false)

    await list.getByRole('button', { name: 'Notifications for Push' }).click()
    await expect(page).toHaveURL(/#settings\/notifications$/)
    await expect(setupList(page)).toHaveCount(0)

    await page.goto('/#home')
    await setupButton(page).click()
    await setupList(page).getByRole('button', { name: 'Details for Sandbox' }).click()
    await expect(page.getByRole('dialog', { name: 'Doctor' }).getByRole('region', { name: 'Sandbox' })).toContainText(
      'bwrap cannot create user namespaces',
    )
  })

  test('the caution button opens by keyboard, and Esc closes it and returns focus', async ({ page }) => {
    await serveDoctor(page, () => missingOnly(['push']))
    await page.goto('/#home')
    const button = setupButton(page)
    await expect(button).toHaveAccessibleName('Still to set up: 1 item')
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(setupList(page).getByRole('listitem')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(setupList(page)).toHaveCount(0)
    await expect(button).toBeFocused()
    await page.keyboard.press('Space')
    await expect(setupList(page)).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(setupList(page).getByRole('button', { name: 'Dismiss' })).toBeFocused()
    await page.keyboard.press('Escape')
  })

  test('a dismissed list stays away until something new is missing', async ({ page }) => {
    let report = missingOnly(['push'])
    await serveDoctor(page, () => report)
    await page.goto('/#home')
    await setupButton(page).click()
    await setupList(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(setupButton(page)).toHaveCount(0)
    const read = doctorRead(page)
    await page.reload()
    await read
    await expect(page.getByTestId('home-graph')).toBeVisible()
    await expect(setupButton(page)).toHaveCount(0)

    report = missingOnly(['push', 'section-sandbox'])
    await page.reload()
    await expect(setupButton(page)).toHaveAccessibleName('Still to set up: 2 items')
    await setupButton(page).click()
    await expect(setupList(page).getByRole('listitem')).toHaveCount(2)
  })

  test('neither button nor card shows when nothing is missing', async ({ page }) => {
    await serveDoctor(page, () => missingOnly([]))
    const read = doctorRead(page)
    await page.goto('/#home')
    await read
    await expect(page.getByTestId('home-graph')).toBeVisible()
    await expect(setupButton(page)).toHaveCount(0)
    await expect(firstDayCard(page)).toHaveCount(0)
  })
})

test.describe("the server's own doctor", () => {
  test.use({ doctorReport: 'live' })

  test('Doctor in Status lists every check, passing ones included, and checks again', async ({ page }) => {
    test.slow()
    await page.goto('/#agents')
    const row = await reachStatusItem(page, /^Doctor: /)
    await row.click()
    const doctor = page.getByRole('dialog', { name: 'Doctor' })
    const runtime = doctor.getByRole('region', { name: 'Runtime' })
    await expect(runtime.locator('[data-state="ok"]').filter({ hasText: /^node \d/ })).toBeVisible({ timeout: 30_000 })
    for (const section of ['Sign-in', 'Notifications', 'Agents', 'Backups', 'Disk', 'Database', 'Sandbox']) {
      await expect(doctor.getByRole('region', { name: section })).toBeVisible()
    }
    const rerun = page.waitForResponse(
      (res) => res.url().endsWith('/api/system/doctor') && res.request().method() === 'POST',
    )
    await doctor.getByRole('button', { name: 'Check again' }).click()
    expect((await rerun).ok()).toBe(true)
    await expect(doctor.getByRole('button', { name: 'Check again' })).toBeEnabled({ timeout: 30_000 })
  })
})
