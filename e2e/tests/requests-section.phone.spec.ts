import type { Page } from '@playwright/test'
import { CHECKS_PROMPT, PUSH_PROMPT } from './support/fake-question.js'
import { expect, test } from './support/fixtures.js'
import { listMenuButton, sectionHeading } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  agentQuestions,
  askingAgent,
  openRequestsFromMenu,
  requestsDrawer,
  requestsSection,
  sectionCount,
} from './support/questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'requests-section.phone' })

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Tabs' })

test('on a phone the tab bar holds Requests after Home, with no count while none are open', async ({ page }) => {
  await page.goto('/#home')
  await expect(tabs(page).getByRole('button')).toHaveText(['Agents', 'Home', 'New agent', 'Requests', 'More'])
  await expect(sectionCount(requestsSection(page))).toHaveCount(0)
  await requestsSection(page).tap()
  await expect(page).toHaveURL(/#requests$/)
  await expect(sectionHeading(page, 'Requests')).toBeVisible()
  await expectFitsPhone(page, 'Requests with none open')
  await tabs(page).getByRole('button', { name: 'Home', exact: true }).tap()
  await expect(page).toHaveURL(/#home$/)

  await page.evaluate(() => {
    window.location.hash = 'agents/questions'
  })
  await expect(page).toHaveURL(/#requests$/)
  await expect(sectionHeading(page, 'Requests')).toBeVisible()
  await expect(requestsSection(page)).toHaveAttribute('aria-current', 'page')
})

test('on a phone the Requests tab counts pending requests, the Agents list offers none, and the agent opens its drawer', async ({
  page,
  request,
}) => {
  const pusher = await askingAgent(request, 'Phone section pusher', PUSH_PROMPT)
  const checker = await askingAgent(request, 'Phone section checker', CHECKS_PROMPT)
  await page.goto('/#agents')
  await listMenuButton(page).tap()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Archived' })).toBeVisible()
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /request/i })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const row = requestsSection(page)
  await expect(sectionCount(row)).toHaveText('3')
  await expect(row).toHaveAccessibleDescription('3 requests wait on you')
  await expectFitsPhone(page, 'tab bar with the Requests count')
  await row.tap()
  await expect(page).toHaveURL(/#requests$/)
  await expect(agentQuestions(page, pusher)).toBeVisible()
  await expect(agentQuestions(page, checker)).toBeVisible()

  await page.goto(`/#agents/${checker.id}`)
  await page.getByRole('button', { name: 'Answer 2 requests' }).tap()
  const drawer = requestsDrawer(page)
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole('region', { name: /^Questions from / })).toHaveCount(1)

  await page.goto('/#home')
  await openRequestsFromMenu(page)
  await expect(page).toHaveURL(/#requests$/)
  await page.getByRole('button', { name: `Skip ${pusher.title}` }).tap()
  await page.getByRole('button', { name: `Skip ${checker.title}` }).tap()
  await expect(page).toHaveURL(/#requests$/)
  await expect(page.getByRole('main')).toContainText('Nothing waits on you.')
})
