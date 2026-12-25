import { paths } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'
import { moreRow } from './support/phone-agent.js'
import { FANOUT, SEEDS, seedTask, streamRunning } from './support/subtasks.js'

test('subagent cards fit a phone without scrolling the transcript sideways', async ({ page }) => {
  const id = await seedTask(unique('Phone fan out'), paths.checkout, SEEDS.fanOut())
  await page.goto(`/#agents/${id}`)
  const pane = page.getByRole('region', { name: 'Transcript' })
  const cards = pane.getByTestId('subtask-card')
  await expect(cards).toHaveCount(3)
  expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  const edge = await pane.evaluate((el) => el.getBoundingClientRect().right)
  for (const open of await pane.getByRole('button', { name: /^Open subagent/ }).all()) {
    const box = await open.boundingBox()
    expect((box?.x ?? Infinity) + (box?.width ?? 0)).toBeLessThanOrEqual(edge)
  }
})

test('a subagent card stays one line on a phone with full-size touch targets', async ({ page, request }) => {
  const id = await seedTask(unique('Phone running subagent'), paths.checkout, SEEDS.fanOut())
  await streamRunning(page, request, id, FANOUT.dashboard.id)
  await page.goto(`/#agents/${id}`)
  const cards = page.getByRole('region', { name: 'Transcript' }).getByTestId('subtask-card')
  const running = cards.nth(0)
  await expect(running.getByRole('img', { name: 'running' })).toBeVisible()
  await expect(running).not.toContainText(/running|tool uses|tokens/)
  const row = running.getByTestId('subtask-row')
  for (const name of ['Show call and report', `Open subagent ${FANOUT.dashboard.description}`]) {
    const box = await row.getByRole('button', { name }).boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(44)
    expect(box?.height).toBeGreaterThanOrEqual(44)
  }
  expect((await row.boundingBox())?.height).toBeLessThanOrEqual(52)
  const done = cards.nth(1)
  await expect(done.getByRole('img', { name: 'done' })).toBeVisible()
  await done.getByRole('button', { name: 'Show call and report' }).tap()
  await expect(done.locator('pre', { hasText: FANOUT.agentReport })).toBeVisible()
})

test('the phone More sheet offers the PRs and lists the subagents', async ({ page }) => {
  const id = await seedTask(unique('Phone subagents'), paths.checkout, SEEDS.fanOut())
  await page.goto(`/#agents/${id}`)
  const header = page.getByTestId('agent-header')
  await expect(header.getByTestId('subagents-button')).toHaveCount(0)
  await header.getByRole('button', { name: 'More actions' }).tap()
  await expect(moreRow(page, 'Pull requests')).toBeVisible()
  await moreRow(page, 'Subagents').tap()
  const sheet = page.getByTestId('subagents-sheet')
  await expect(sheet).toContainText('4 subagents')
  const rows = sheet.getByTestId('subagent-row')
  await expect(rows).toHaveCount(4)
  await rows.first().tap()
  await expect(sheet).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}/`))
})
