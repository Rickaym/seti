import {
  activeLoginName,
  fakeToken,
  hostAccessToken,
  LOGINS_ENV,
  saveLogin,
  savedLogins,
} from './support/claude-logins.js'
import { expect, test, toasts } from './support/fixtures.js'
import { reachStatusItem } from './support/frame.js'
import { expectTouchTarget } from './support/phone-layout.js'

test.use({ serverEnv: LOGINS_ENV })

test('switches the Claude login from the status under More on a phone, and the logins fit the screen', async ({
  page,
  request,
}) => {
  await savedLogins(request)
  await saveLogin(request, 'work', 'Work')
  await saveLogin(request, 'home', 'Personal')

  await page.goto('/#settings/runtimes')
  const logins = page.getByRole('main').getByRole('region', { name: 'Saved logins' })
  await expect(logins.getByTestId('saved-login')).toHaveCount(2)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)

  await page.goto('/#agents')
  const account = await reachStatusItem(page, /^Claude account/)
  await expect(activeLoginName(page)).toHaveText('Personal')
  await account.tap()
  const work = page.getByRole('menu').getByRole('menuitem', { name: 'Switch to Work' })
  await expectTouchTarget(work)
  await work.tap()
  await expect(toasts(page).filter({ hasText: 'Using Work' })).toBeVisible()
  await expect(activeLoginName(page)).toHaveText('Work')
  expect(hostAccessToken()).toBe(fakeToken('work', 'access'))

  await page.goto('/#settings/runtimes')
  await logins.getByTestId('saved-login').filter({ hasText: 'Personal' }).getByRole('button', { name: 'Use' }).tap()
  await expect(toasts(page).filter({ hasText: 'Using Personal' })).toBeVisible()
  expect(hostAccessToken()).toBe(fakeToken('home', 'access'))
})
