import { CHECKS_PROMPT, PUSH_PROMPT } from './support/fake-question.js'
import { expect, test } from './support/fixtures.js'
import { listMenuButton, sectionGroup, sidebar } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  agentQuestions,
  askingAgent,
  nothingWaits,
  requestsDrawer,
  requestsSection,
  sectionCount,
} from './support/questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'requests-section' })

test('Requests sits below Home in the sidebar with no digit, and stays while none are open', async ({ page }) => {
  await page.goto('/#home')
  const row = requestsSection(page)
  await expect(row).toBeVisible()
  const work = sectionGroup(page, 'Work')
  const labels = await work.getByRole('button').evaluateAll((buttons) => buttons.map((b) => b.textContent.trim()))
  expect(labels).toEqual(['Home', 'Requests', expect.stringMatching(/^EA/)])
  await expect(sectionCount(row)).toHaveCount(0)
  await expect(row).not.toHaveAttribute('aria-keyshortcuts')

  await row.click()
  await expect(page).toHaveURL(/#requests$/)
  await expect(row).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'Requests' })).toBeVisible()
  await page.keyboard.press('Alt+4')
  await expect(page).toHaveURL(/#context$/)
  await page.keyboard.press('Alt+5')
  await expect(page).toHaveURL(/#settings$/)
})

test('the row counts pending requests, the Agents list offers no Requests, and the agent opens its drawer', async ({
  page,
  request,
}) => {
  const pusher = await askingAgent(request, 'Section pusher', PUSH_PROMPT)
  const checker = await askingAgent(request, 'Section checker', CHECKS_PROMPT)
  await page.goto(`/#agents/${checker.id}`)
  const row = requestsSection(page)
  await expect(sectionCount(row)).toHaveText('3')
  await expect(row).toHaveAccessibleDescription('3 requests wait on you')

  await listMenuButton(sidebar(page)).click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Archived' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Import sessions' })).toBeVisible()
  await expect(menu.getByText(/Requests/)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()

  await page.getByRole('button', { name: 'Answer 2 requests' }).click()
  const drawer = requestsDrawer(page)
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole('region', { name: /^Questions from / })).toHaveCount(1)
  await expect(page).toHaveURL(new RegExp(`#agents/${checker.id}$`))

  await row.click()
  await expect(page).toHaveURL(/#requests$/)
  await expect(agentQuestions(page, pusher)).toBeVisible()
  await expect(agentQuestions(page, checker)).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`#agents/${checker.id}$`))

  await row.click()
  await page.getByRole('button', { name: `Skip ${pusher.title}` }).click()
  await page.getByRole('button', { name: `Skip ${checker.title}` }).click()
  await expect(nothingWaits(page)).toBeVisible()
  await expect(page).toHaveURL(/#requests$/)
  await expect(sectionCount(row)).toHaveCount(0)
})

test('the old #questions and #agents/questions addresses open Requests and leave no entry', async ({ page }) => {
  await page.goto('/#home')
  await page.evaluate(() => {
    window.location.hash = 'agents/questions'
  })
  await expect(page).toHaveURL(/#requests$/)
  await expect(page.getByRole('heading', { name: 'Requests' })).toBeVisible()
  await expect(requestsSection(page)).toHaveAttribute('aria-current', 'page')
  await page.goBack()
  await expect(page).toHaveURL(/#home$/)

  await page.goto('about:blank')
  await page.goto('/#agents/questions')
  await expect(page).toHaveURL(/#requests$/)
  await page.goBack()
  await expect(page).toHaveURL('about:blank')

  await page.goto('about:blank')
  await page.goto('/#questions')
  await expect(page).toHaveURL(/#requests$/)
  await expect(page.getByRole('heading', { name: 'Requests' })).toBeVisible()
})
