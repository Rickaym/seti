import { PERMISSION_DONE } from './support/fake-permission.js'
import { expect, test } from './support/fixtures.js'
import { expectCardClear, secondDeployWaits } from './support/own-nav-request.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('your message steps never cover a request card on a desktop', async ({ page, request }) => {
  const id = await secondDeployWaits(request)
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('main').getByRole('region', { name: 'Permission request for Bash' })
  await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeInViewport()
  await expectCardClear(page, card)
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(page.getByRole('main').getByText(PERMISSION_DONE, { exact: true }).last()).toBeVisible()
  await expect(page.getByTestId('own-message-nav')).toBeVisible()
})
