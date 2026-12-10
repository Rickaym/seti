import { subagentPrompt } from './support/fake-subagent.js'
import { expect, test, unique } from './support/fixtures.js'
import { installProbe, readProbe, startCounting } from './support/grid-perf.js'
import {
  LONG_LIST,
  LONG_LIST_BOUNDS as BOUNDS,
  seedManySubagents,
  trackSubtaskEvents,
} from './support/many-subagents.js'
import { tapMoreAction } from './support/phone-agent.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a long subagents list opens in the phone sheet, scrolls and takes one more without freezing', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  const id = await seedManySubagents(unique('Many subagents phone'), LONG_LIST)
  await page.addInitScript(installProbe)
  const events = await trackSubtaskEvents(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: BOUNDS.throttle })
  await page.goto(`/#agents/${id}`)
  await expect(page.getByTestId('agent-header')).toBeVisible()

  const before = await startCounting(page)
  await tapMoreAction(page, 'Subagents')
  const sheet = page.getByTestId('subagents-sheet')
  const rows = sheet.getByTestId('subagent-row')
  await expect(sheet).toContainText(`${String(LONG_LIST)} subagents`)
  await expect(rows.first()).toBeVisible()
  const opened = await readProbe(page, before)
  const mounted = await rows.count()

  const updated = await startCounting(page)
  const prompt = subagentPrompt('One more')
  expect((await request.post(`/api/tasks/${id}/messages`, { data: { prompt } })).ok()).toBe(true)
  await expect(sheet).toContainText(`${String(LONG_LIST + 1)} subagents`, { timeout: 30_000 })
  const update = await readProbe(page, updated)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

  const [, ...changes] = events()
  const reading = { opened, mounted, update, changes }
  test.info().annotations.push({ type: 'subagents sheet', description: JSON.stringify(reading) })
  expect(mounted, 'rows mounted').toBeLessThan(BOUNDS.rows)
  expect(opened.renders['subagents-sheet'] ?? 0, 'components rendered opening the sheet').toBeLessThan(BOUNDS.renders)
  expect(update.renders['subagents-sheet'] ?? 0, 'components rendered taking one more subagent').toBeLessThan(
    BOUNDS.renders,
  )
  expect(Math.max(...changes), 'bytes of a stream event after the whole list').toBeLessThan(BOUNDS.changeBytes)

  await expectTouchTarget(rows.first())
  const list = sheet.getByRole('list')
  await list.evaluate((element) => {
    element.parentElement?.scrollTo({ top: element.scrollHeight })
  })
  const last = sheet.getByRole('button', { name: new RegExp(`\\bSubagent ${String(LONG_LIST)}\\b`) })
  await expect(last).toBeInViewport()
  expect(await rows.count(), 'rows mounted at the end of the list').toBeLessThan(BOUNDS.rows)
  await last.tap()
  await expect(sheet).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}/sub/toolu_many_${String(LONG_LIST)}$`))
})
