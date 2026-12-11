import type { Page } from '@playwright/test'
import { startCalm, tokenColour } from './support/calm-layout.js'
import { seedChangeRequest } from './support/change-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { acknowledgeMissed, deployingAgent, kindFilter, requestsGroup, settleOthers } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const kindSection = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const bash = 'Permission request for Bash'

const seedHost = async () => {
  const host = `${unique('calm')}.fixtures.example.com`
  return seedChangeRequest({ kind: 'allow_host', host, port: 443 }, `Asks for access to ${host}:443`)
}

test('with the Calm layout off the Requests page keeps one framed group per agent', async ({ page, request }) => {
  const deployer = await deployingAgent(request, 'Classic page deployer')
  await page.goto('/#requests')
  const group = requestsGroup(page, deployer.title)
  await expect(group.getByRole('region', { name: bash })).toBeVisible()
  await expect(group).toHaveCSS('border-top-style', 'solid')
  await expect(group.getByRole('region', { name: bash })).toHaveCSS('border-top-left-radius', '0px')
  await expect(kindSection(page, 'Tools')).toHaveCount(0)
  await expect(group.getByRole('button', { name: `Open ${deployer.title}` })).toBeVisible()
})

test('Calm Requests lists asks by kind with the filter in the header, each answered in place', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const deployer = await deployingAgent(request, 'Calm page deployer')
  const access = await seedHost()
  await page.goto('/#requests')

  const tools = kindSection(page, 'Tools')
  await expect(tools.getByRole('heading')).toHaveText(/^Tools\s*\d+$/)
  const sign = tools.getByRole('heading').locator('[data-glyph="blocked"]')
  await expect(sign).toHaveCSS('color', await tokenColour(page, '--attention'))
  await expect(kindSection(page, 'Access').getByRole('heading').locator('[data-glyph]')).toHaveCount(0)
  const filterBox = await kindFilter(page).boundingBox()
  const toolsBox = await tools.boundingBox()
  expect(filterBox?.y ?? 1e6).toBeLessThan(toolsBox?.y ?? 0)

  const card = requestsGroup(page, deployer.title).getByRole('region', { name: bash })
  await expect(card).toHaveCSS('border-top-left-radius', '16px')
  await expect(card.getByRole('button', { name: 'Allow', exact: true })).toHaveCSS(
    'background-color',
    await tokenColour(page, '--attention'),
  )

  await kindFilter(page)
    .getByRole('button', { name: /^Access/ })
    .click()
  await expect(tools).toHaveCount(0)
  await expect(requestsGroup(page, access.title)).toBeVisible()
  await kindFilter(page).getByRole('button', { name: /^All/ }).click()

  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(requestsGroup(page, deployer.title)).toHaveCount(0)
  await expect(page).toHaveURL(/#requests$/)

  await requestsGroup(page, access.title)
    .getByRole('button', { name: `Open ${access.title}` })
    .click()
  await expect(page).toHaveURL(new RegExp(`#agents/${access.taskId}$`))
})

test('Calm Requests says in one line that nothing waits, and stays open', async ({ page, request }) => {
  await startCalm(page)
  await settleOthers(request, [])
  await acknowledgeMissed(request)
  await page.goto('/#requests')
  await expect(main(page).getByText('Nothing waits on you.', { exact: true })).toBeVisible()
  await expect(main(page).locator('svg.lucide-inbox')).toHaveCount(0)
  await expect(page).toHaveURL(/#requests$/)
})
