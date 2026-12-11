import { startCalm, tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { deployingAgent, requestsGroup } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('with the Calm layout off a phone keeps the framed agent groups on Requests', async ({ page, request }) => {
  const deployer = await deployingAgent(request, 'Classic phone deployer')
  await page.goto('/#requests')
  const card = requestsGroup(page, deployer.title).getByRole('region', { name: 'Permission request for Bash' })
  await expect(card).toHaveCSS('border-top-left-radius', '0px')
  await expect(page.getByRole('main').getByRole('region', { name: 'Tools', exact: true })).toHaveCount(0)
})

test('a phone answers a Calm request in place, with thumb-sized buttons and nothing sideways', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const deployer = await deployingAgent(request, 'Calm phone deployer')
  await page.goto('/#requests')
  const tools = page.getByRole('main').getByRole('region', { name: 'Tools', exact: true })
  await expect(tools.getByRole('heading').locator('[data-glyph="blocked"]')).toHaveCSS(
    'color',
    await tokenColour(page, '--attention'),
  )
  const card = requestsGroup(page, deployer.title).getByRole('region', { name: 'Permission request for Bash' })
  await expect(card).toHaveCSS('border-top-left-radius', '16px')
  const allow = card.getByRole('button', { name: 'Allow', exact: true })
  expect((await allow.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43)
  const open = requestsGroup(page, deployer.title).getByRole('button', { name: `Open ${deployer.title}` })
  expect((await open.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await allow.click()
  await expect(requestsGroup(page, deployer.title)).toHaveCount(0)
  await expect(page).toHaveURL(/#requests$/)
})
