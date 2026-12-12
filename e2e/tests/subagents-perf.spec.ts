import { agentHeader, pickMore } from './support/calm-header.js'
import { subagentPrompt } from './support/fake-subagent.js'
import { expect, test, unique } from './support/fixtures.js'
import { installProbe, readProbe, startCounting } from './support/grid-perf.js'
import {
  clickUntilRows,
  LONG_LIST,
  LONG_LIST_BOUNDS as BOUNDS,
  nodesIn,
  seedManySubagents,
  trackSubtaskEvents,
} from './support/many-subagents.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const POPOVER = '[data-testid="subagents-popover"]'
const SUBAGENTS_ROW = '[role="menuitem"][aria-label^="Subagents"]'

/** A row's accessible name: its status, its description and its run time. */
const named = (n: number) => new RegExp(`\\bSubagent ${String(n)}\\b`)

test('a long subagents list opens and takes one more subagent without freezing', async ({ page, request }) => {
  test.setTimeout(120_000)
  const id = await seedManySubagents(unique('Many subagents'), LONG_LIST)
  await page.addInitScript(installProbe)
  const events = await trackSubtaskEvents(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: BOUNDS.throttle })
  await page.goto(`/#agents/${id}`)
  await agentHeader(page).getByRole('button', { name: 'More actions' }).click()
  const row = page.getByRole('menu').getByRole('menuitem', { name: /^Subagents/ })
  await expect(row).toHaveAccessibleName(`Subagents, ${String(LONG_LIST)} subagents`, { timeout: 30_000 })

  const before = await startCounting(page)
  const paintMs = await clickUntilRows(page, SUBAGENTS_ROW, `${POPOVER} [data-index]`)
  const opened = await readProbe(page, before)
  const popover = page.getByTestId('subagents-popover')
  const mounted = await popover.getByTestId('subagent-row').count()
  const nodes = await nodesIn(page, POPOVER)

  const updated = await startCounting(page)
  const prompt = subagentPrompt('One more')
  expect((await request.post(`/api/tasks/${id}/messages`, { data: { prompt } })).ok()).toBe(true)
  await expect(popover).toContainText(`${String(LONG_LIST + 1)} subagents`, { timeout: 30_000 })
  await expect(popover.getByText('One more')).toBeVisible()
  const update = await readProbe(page, updated)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

  const [full = 0, ...changes] = events()
  const reading = { paintMs: Math.round(paintMs), opened, mounted, nodes, update, full, changes }
  test.info().annotations.push({ type: 'subagents list', description: JSON.stringify(reading) })
  expect(mounted, 'rows mounted').toBeLessThan(BOUNDS.rows)
  expect(nodes, 'elements in the open list').toBeLessThan(BOUNDS.nodes)
  expect(opened.renders['subagents-popover'] ?? 0, 'components rendered opening the list').toBeLessThan(BOUNDS.renders)
  expect(update.renders['subagents-popover'] ?? 0, 'components rendered taking one more subagent').toBeLessThan(
    BOUNDS.renders,
  )
  expect(changes.length, 'stream events after the whole list').toBeGreaterThan(0)
  expect(Math.max(...changes), 'bytes of a stream event after the whole list').toBeLessThan(BOUNDS.changeBytes)
})

test('keyboard and screen readers reach every row of a long subagents list', async ({ page }) => {
  const id = await seedManySubagents(unique('Many subagents keys'), LONG_LIST)
  await page.goto(`/#agents/${id}`)
  await pickMore(page, /^Subagents/)
  const popover = page.getByTestId('subagents-popover')
  const rows = popover.getByTestId('subagent-row')
  await rows.first().focus()
  await expect(popover.getByRole('listitem').first()).toHaveAttribute('aria-setsize', String(LONG_LIST))

  await page.keyboard.press('End')
  const last = popover.getByRole('button', { name: named(LONG_LIST) })
  await expect(last).toBeFocused()
  await expect(last).toBeInViewport()
  await expect(last.locator('..')).toHaveAttribute('aria-posinset', String(LONG_LIST))
  await page.keyboard.press('ArrowUp')
  await expect(popover.getByRole('button', { name: named(LONG_LIST - 1) })).toBeFocused()
  await page.keyboard.press('Home')
  await expect(popover.getByRole('button', { name: named(1) })).toBeFocused()
  expect(await rows.count(), 'rows mounted after the trip').toBeLessThan(BOUNDS.rows)

  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(popover).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}/sub/toolu_many_2$`))
})
