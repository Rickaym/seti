import type { Page } from '@playwright/test'
import { listedSubtasks, type Envelope, type SubtaskBrief, type TaskListEntry } from '@seti/shared'
import { agentHeader, pickMore } from './support/calm-header.js'
import { paths } from './support/env.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { agentList } from './support/frame.js'
import { expectHint } from './support/hint.js'
import { FANOUT, SEEDS, fetchFresh, seedTask, streamRunning } from './support/subtasks.js'

const transcript = (page: Page) => page.getByRole('region', { name: 'Transcript' })
const rowOf = (page: Page, id: string) => agentList(page).locator(`[data-task-id="${id}"] [data-row-nav]`)

test.describe('subtasks', () => {
  const titles = {
    fanOut: unique('Fan out release checks'),
    many: unique('Research six'),
    imported: unique('Imported'),
    plain: unique('No subagents'),
  }
  const ids = { fanOut: '', many: '', imported: '' }

  test.beforeAll(async () => {
    ids.fanOut = await seedTask(titles.fanOut, paths.checkout, SEEDS.fanOut())
    ids.many = await seedTask(titles.many, paths.checkout, SEEDS.many())
    ids.imported = await seedTask(titles.imported, paths.checkout, SEEDS.imported())
  })

  test('keeps every agent row one line with no subagent mark in the list', async ({ page, request }) => {
    const plain = await seedTask(titles.plain, paths.checkout, [])
    const briefs = await apiData<SubtaskBrief[]>(request, `/tasks/${ids.fanOut}/subtasks`)
    await page.route('**/api/tasks', async (route) => {
      const response = await fetchFresh(route)
      const body = (await response.json()) as Envelope<TaskListEntry[]>
      const running = briefs.map((brief) =>
        brief.tool_use_id === FANOUT.dashboard.id ? { ...brief, status: 'running' as const, ended_at: null } : brief,
      )
      const data = body.data.map((task) => (task.id === ids.fanOut ? { ...task, ...listedSubtasks(running) } : task))
      await route.fulfill({ response, json: { ...body, data } })
    })
    await page.goto('/#agents')
    const [fanOut, many, imported, none] = [ids.fanOut, ids.many, ids.imported, plain].map((id) => rowOf(page, id))
    if (fanOut === undefined || many === undefined || imported === undefined || none === undefined) {
      throw new Error('four rows')
    }
    const heights = await Promise.all(
      [fanOut, many, imported, none].map(async (row) => (await row.boundingBox())?.height ?? 0),
    )
    expect(new Set(heights).size, heights.join(', ')).toBe(1)
    await expect(page.getByTestId('subagent-row')).toHaveCount(0)

    for (const row of [fanOut, many, imported, none]) {
      await expect(row.locator('svg.lucide-network')).toHaveCount(0)
    }
    await expect(fanOut.getByRole('img', { name: 'running', exact: true })).toBeVisible()
    await expect(fanOut).toHaveAccessibleDescription(/running: 1 subagent running$/)
  })

  test('the header More menu lists the subagents and opens one', async ({ page }) => {
    await page.goto(`/#agents/${ids.fanOut}`)
    await expect(page.getByRole('main').getByRole('region', { name: 'Subagents' })).toHaveCount(0)
    await agentHeader(page).getByRole('button', { name: 'More actions' }).click()
    const row = page.getByRole('menu').getByRole('menuitem', { name: /^Subagents/ })
    await expect(row).toHaveAccessibleName('Subagents, 4 subagents, 1 failed')
    await row.click()
    const popover = page.getByTestId('subagents-popover')
    const listed = popover.getByTestId('subagent-row')
    await expect(listed).toHaveText([
      /Check dashboard CI/,
      /Read flaky test log/,
      /Review agent changes/,
      /Audit on-prem manifests/,
    ])
    await expect(listed.nth(3).getByRole('img', { name: 'failed' })).toBeVisible()
    const left = async (index: number) => (await listed.nth(index).getByRole('img').boundingBox())?.x ?? 0
    expect(await left(1)).toBeGreaterThan(await left(0))
    await listed.nth(1).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${ids.fanOut}/sub/${FANOUT.nested.id}$`))
    await expect(popover).toHaveCount(0)
    await expect(agentHeader(page).getByRole('heading', { name: FANOUT.nested.description })).toBeVisible()

    await page.goto(`/#agents/${ids.imported}`)
    await pickMore(page, 'Subagents, 1 subagent, 1 no report')
    const imported = page.getByTestId('subagents-popover').getByTestId('subagent-row')
    await expect(imported).toHaveText(['Map voice-bot LLM seam'])
    await expect(imported.getByRole('img', { name: 'no report' })).toBeVisible()
    await imported.click()
    await expect(page).toHaveURL(new RegExp(`#agents/${ids.imported}/sub/toolu_seed_imported$`))
    await expect(page.getByText('This transcript holds no messages of this subagent.')).toBeVisible()
  })

  test('shows one card per subagent in the parent transcript', async ({ page }) => {
    await page.goto(`/#agents/${ids.fanOut}`)
    const pane = transcript(page)
    await expect(pane.getByText('All three checks are back')).toBeVisible()
    const cards = pane.getByTestId('subtask-card')
    await expect(cards).toHaveCount(3)
    const dashboard = cards.nth(0)
    await expect(dashboard.getByRole('img', { name: 'done' })).toBeVisible()
    await expect(dashboard).toContainText('Check dashboard CI')
    await expect(dashboard).not.toContainText('general-purpose')
    await expect(dashboard.getByTestId('subtask-row')).toHaveAttribute(
      'aria-description',
      'general-purpose | background',
    )
    await expect(dashboard.getByTestId('subtask-summary')).toHaveText('Dashboard CI')
    await expect(cards.nth(2).getByRole('img', { name: 'failed' })).toBeVisible()
    await expect(pane.getByText(FANOUT.subagentCommand)).toHaveCount(0)
    await expect(pane.getByText(FANOUT.nestedCommand)).toHaveCount(0)
    await expect(pane.getByText('Agent call and report')).toHaveCount(0)

    const review = cards.nth(1)
    const unfold = review.getByRole('button', { name: 'Show call and report' })
    await expect(unfold).toHaveAttribute('aria-expanded', 'false')
    await unfold.click()
    await expect(review.getByRole('button', { name: 'Hide call and report' })).toHaveAttribute('aria-expanded', 'true')
    await expect(review.locator('pre', { hasText: FANOUT.agentReport })).toBeVisible()
    await expect(review.getByText('Seeded prompt: Review agent changes.')).toBeVisible()

    await dashboard.getByRole('button', { name: 'Show call and report' }).click()
    await dashboard.getByRole('button', { name: 'Report', exact: true }).click()
    await expect(dashboard.getByTestId('subtask-report')).toContainText('All 14 checks pass on #42')
  })

  test('keeps a running subagent card to one line with no stats', async ({ page, request }) => {
    const id = await seedTask(unique('Fan out running'), paths.checkout, SEEDS.fanOut())
    await streamRunning(page, request, id, FANOUT.dashboard.id)
    await page.goto(`/#agents/${id}`)
    const card = transcript(page).getByTestId('subtask-card').nth(0)
    await expect(card.getByRole('img', { name: 'running' })).toBeVisible()
    await expect(card.getByTestId('subtask-summary')).toHaveCount(0)
    await expect(card).not.toContainText(/running|tool uses|tokens|last:/)
    await expectHint(page, card.locator('[data-subtask-status]'), 'running')
    const open = card.getByRole('button', { name: `Open subagent ${FANOUT.dashboard.description}` })
    await expect(open).toHaveText('')
    expect((await card.boundingBox())?.height).toBeLessThanOrEqual(40)
    expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
  })

  test('opens a subtask as its own read-only view', async ({ page }) => {
    await page.goto(`/#agents/${ids.fanOut}`)
    await transcript(page)
      .getByRole('button', { name: `Open subagent ${FANOUT.dashboard.description}` })
      .click()
    await expect(page).toHaveURL(new RegExp(`#agents/${ids.fanOut}/sub/${FANOUT.dashboard.id}$`))
    await expect(page.getByRole('heading', { name: FANOUT.dashboard.description })).toBeVisible()
    await expect(page.getByText('background', { exact: true })).toBeVisible()
    await expect(page.getByText(/Read-only\. The parent agent directs this subagent/)).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Stop subagent' })).toHaveCount(0)

    const pane = transcript(page)
    await expect(pane.getByText(`Ran ${FANOUT.subagentCommand}`)).toBeVisible()
    await expect(pane.getByText(FANOUT.nestedCommand)).toHaveCount(0)
    await expect(pane.getByTestId('subtask-report')).toContainText('All 14 checks pass on #42')
    await expect(pane.getByTestId('subtask-card')).toHaveCount(1)

    await pane.getByRole('button', { name: `Open subagent ${FANOUT.nested.description}` }).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${ids.fanOut}/sub/${FANOUT.nested.id}$`))
    await expect(transcript(page).getByText(`Ran ${FANOUT.nestedCommand}`)).toBeVisible()
    await page.getByRole('button', { name: FANOUT.dashboard.description, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${ids.fanOut}/sub/${FANOUT.dashboard.id}$`))

    await page.getByRole('button', { name: titles.fanOut, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${ids.fanOut}$`))
    await expect(transcript(page).getByTestId('subtask-card')).toHaveCount(3)
  })
})
