import { awayWhile, BRIEF_ENV, briefToast, finishedAgent, waitingBrief, setFinished } from './support/attention.js'
import { briefOnlyForOwnTurn } from './support/finished-origin.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { showNotices } from './support/request-notices.js'

test.use({ serverEnv: BRIEF_ENV })

test.beforeEach(async ({ request }) => {
  await setFinished(request, 'brief')
})

test.afterEach(async ({ request }) => {
  await setFinished(request, 'silent')
})

const BRIEF_MS = 15_000

test('on a phone the brief fits, a tap opens the agent, and Close drops it', async ({ page, request }) => {
  test.setTimeout(90_000)
  await page.goto('/#agents')
  await expect(page.getByRole('main')).toBeVisible()
  const doneTitle = unique('Phone brief')
  const askTitle = unique('Phone asks')
  let done = ''
  await awayWhile(page, async () => {
    done = await finishedAgent(request, doneTitle)
    await finishedAgent(request, askTitle, true)
  })

  await expect(page.locator('[data-notice-bar]')).toBeVisible({ timeout: BRIEF_MS })
  await showNotices(page)
  const brief = briefToast(page)
  await expect(brief).toBeVisible()
  await expect(brief.getByRole('button').filter({ hasText: askTitle })).toBeVisible()
  await expectFitsPhone(page, 'since-you-left brief')
  const toast = page.locator('[data-notice="toast"]').filter({ has: brief })
  await toast.screenshot({ path: test.info().outputPath('brief.png') })

  await brief.getByRole('button').filter({ hasText: doneTitle }).tap()
  await expect(page).toHaveURL(new RegExp(`#agents/${done}$`))
  await expect(page.getByRole('dialog', { name: 'Notifications' }), 'the sheet closes on the way').toBeHidden()
  await showNotices(page)
  await toast.getByRole('button', { name: 'Dismiss' }).tap()
  await expect(brief).toBeHidden()
  await expect.poll(async () => waitingBrief(request)).toBeNull()
})

test('on a phone, the brief on return counts and lists only the finished turn the user started', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  await briefOnlyForOwnTurn(page, request, true)
})
