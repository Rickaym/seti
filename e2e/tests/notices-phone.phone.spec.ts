import type { Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { openSeedDb } from './support/db.js'
import { FAIL_PROMPT } from './support/fake-claude.js'
import { fakeEa } from './support/fake-ea.js'
import { PUSH_PROMPT, PUSH_QUESTION } from './support/fake-question.js'
import { armed, expect, test, unique } from './support/fixtures.js'
import { startAgent } from './support/grid.js'
import {
  archiveBurst,
  askers,
  bar,
  chip,
  expectClearOf,
  expectOneLine,
  keyboard,
  openSheet,
  replyBox,
  scrollToMiddle,
  seedReader,
  settle,
  sheet,
  topLine,
  transcriptScroll,
} from './support/notices-phone.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askingAgent, lastReply } from './support/questions.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true, permissions: ['microphone'] })

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await clearScenario(request, agents)
  agents = []
})

const CONTROLS = '[data-composer], [data-composer] button, footer'

/** Starts an agent whose turn fails, which raises a failure notice; returns its id. */
async function failing(page: Page): Promise<string> {
  const title = unique('Failer')
  const response = await page.request.post('/api/tasks', {
    data: { title, prompt: `Please ${FAIL_PROMPT} rate limit reached ${title}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  return ((await response.json()) as Envelope<Task>).data.id
}

/** Opens a long chat, scrolled to its middle; returns its reply field. */
async function readChat(page: Page) {
  const reader = await seedReader(unique('Reader'))
  agents.push(reader)
  await page.goto(`/#agents/${reader}`)
  const field = page.locator('[data-composer] textarea').first()
  await expect(field).toBeVisible()
  await expect.poll(async () => transcriptScroll(page)).toBeGreaterThanOrEqual(0)
  await scrollToMiddle(page)
  return field
}

for (const open of [false, true]) {
  test(`the reply box and the transcript stay put as notifications come and go, keyboard ${open ? 'open' : 'closed'}`, async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000)
    const full = page.viewportSize() ?? { width: 390, height: 844 }
    const field = await readChat(page)
    if (open) {
      await field.focus()
      await keyboard(page, true, full)
      await expect(page.locator('html')).toHaveAttribute('data-typing', '')
    }
    const box = await replyBox(page)
    const scroll = await transcriptScroll(page)

    const ids = await askers(request, 3)
    agents.push(...ids)
    agents.push(await failing(page))
    if (open) {
      await expect(chip(page)).toHaveText('4')
      await expect(bar(page)).toBeHidden()
    } else {
      await expect(bar(page).getByRole('button', { name: /, 3 more$/ })).toBeVisible()
      await expectClearOf(page, CONTROLS, 'the reply box, the send button or the status bar')
    }
    await expectOneLine(page, 'three requests and a failure')
    expect(await replyBox(page), 'the reply box while notifications show').toEqual(box)
    expect(await transcriptScroll(page), 'the transcript while notifications show').toBe(scroll)

    await settle(request, ids)
    if (open) {
      await expect(chip(page)).toHaveText('1')
    } else {
      await expect(bar(page)).toHaveAttribute('data-notice-tone', 'failure')
    }
    expect(await replyBox(page), 'the reply box once they left').toEqual(box)
    expect(await transcriptScroll(page), 'the transcript once they left').toBe(scroll)
  })
}

test('the notifications cover one line at most, with 1, 3 and 8 waiting and a burst of notices', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  await page.goto('/#agents')
  for (const [count, total] of [
    [1, 1],
    [2, 3],
    [5, 8],
  ] as const) {
    agents.push(...(await askers(request, count)))
    const name = total === 1 ? /^Notifications: [^,]+$/ : new RegExp(`, ${String(total - 1)} more$`)
    await expect(bar(page).getByRole('button', { name })).toBeVisible()
    await expectOneLine(page, `${String(total)} waiting`)
    await expectClearOf(page, 'footer', 'the status bar')
  }

  agents.push(await failing(page))
  agents.push(await failing(page))
  await expect(bar(page).getByRole('button', { name: /, 9 more$/ })).toBeVisible()
  await expectOneLine(page, 'two failures beside 8 waiting')
  agents.push(...(await archiveBurst(page, 5)))
  await expect(topLine(page)).toContainText('Archived')
  await expect(topLine(page)).toHaveCount(1)
  await expectOneLine(page, 'a burst of notices beside failures and requests')
})

test('the sheet lists everything waiting, answers in place and stays open on the next', async ({ page, request }) => {
  test.setTimeout(90_000)
  await page.goto('/#settings')
  agents.push(...(await askers(request, 2)))
  const asker = await askingAgent(request, 'Free text', PUSH_PROMPT)
  agents.push(asker.id)
  const db = openSeedDb()
  await db.run(`UPDATE question SET options = '[]' WHERE task_id = ?`, asker.id)
  await db.close()
  await expect(bar(page).getByRole('button', { name: /, 2 more$/ })).toBeVisible()

  const opened = await openSheet(page)
  const cards = opened.getByRole('region', { name: 'Notifications' }).locator('[data-notice-key]')
  await expect(cards).toHaveCount(3)
  await (await armed(opened.getByRole('button', { name: /^(Allow|Yes): Asker/ }).first())).tap()
  await expect(cards).toHaveCount(2)
  await expect(sheet(page)).toBeVisible()

  const field = opened.getByRole('textbox', { name: `Answer: ${asker.title}` })
  await field.fill('After the tests pass')
  await armed(opened.getByRole('button', { name: `Send: ${asker.title}` }))
  await field.press('Enter')
  await expect.poll(async () => lastReply(request, asker.id)).toContain(`${PUSH_QUESTION} After the tests pass`)
  await expect(cards).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
  await expect(bar(page)).toBeVisible()
})

test('a burst of passing notices is one line that clears itself, and a failure stays', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#agents')
  agents.push(await failing(page))
  await expect(bar(page)).toHaveAttribute('data-notice-tone', 'failure')
  agents.push(...(await archiveBurst(page, 5)))
  await expect(topLine(page)).toHaveCount(1)
  await expect(topLine(page)).toContainText('+4')
  await expectOneLine(page, 'a burst beside a failure')
  await expect(topLine(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(bar(page)).toHaveAttribute('data-notice-tone', 'failure')

  await openSheet(page)
  await expect(sheet(page).locator('[data-notice-tone="failure"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await bar(page).getByRole('button', { name: 'Dismiss' }).tap()
  await expect(bar(page)).toBeHidden()
})

test('with the keyboard up nothing covers the reply box, and the bar returns once it closes', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  const full = page.viewportSize() ?? { width: 390, height: 844 }
  const field = await readChat(page)
  await field.focus()
  await keyboard(page, true, full)
  agents.push(...(await askers(request, 2)))
  await expect(chip(page)).toHaveText('2')
  await expect(bar(page)).toBeHidden()
  await expectClearOf(page, '[data-composer]', 'the reply box')

  await field.blur()
  await keyboard(page, false, full)
  await expect(bar(page)).toBeVisible()
  await expect(chip(page)).toBeHidden()
  await expectClearOf(page, CONTROLS, 'the reply box, the send button or the status bar')
})

test('the open agent raises nothing, its own question included, and a finished turn stays quiet', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  const asker = await askingAgent(request, 'Own question', PUSH_PROMPT)
  agents.push(asker.id)
  await page.goto(`/#agents/${asker.id}`)
  await expect(page.getByRole('contentinfo').getByRole('button', { name: /needs? you/ })).toBeVisible()
  await expect(bar(page)).toBeHidden()
  agents.push(await startAgent(request, unique('Finisher')))
  await expect(page.locator('[data-notice]')).toHaveCount(0)
  await expect(bar(page)).toBeHidden()
})

test('during an EA call the bar stays clear of the call controls', async ({ page, request }) => {
  await page.route('**/api/ea/health', async (route) =>
    route.fulfill({ json: { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true } }),
  )
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await fakeEa(page)
  await page.goto('/#agents')
  agents.push(...(await askers(request, 2)))
  await expect(bar(page)).toBeVisible()
  await page
    .getByRole('contentinfo')
    .getByRole('group', { name: 'EA', exact: true })
    .getByRole('button', { name: 'EA', exact: true })
    .tap()
  const call = page.getByRole('region', { name: 'EA call' })
  await call.getByRole('button', { name: 'Call', exact: true }).tap()
  await expect(call.getByTestId('ea-status')).toHaveText('Listening')
  await expect(bar(page)).toBeVisible()
  await expectClearOf(page, '[data-call-controls], [data-slot="sheet-content"]', 'the call')
  await expectOneLine(page, 'requests during a call')
})
