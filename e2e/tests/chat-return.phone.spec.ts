import type { Page } from '@playwright/test'
import {
  addMissedRows,
  expectOneStep,
  hidePage,
  MISSED_ROWS,
  recordFrames,
  shownRows,
  showPage,
} from './support/chat-return.js'
import { expect, test, unique } from './support/fixtures.js'
import { seedLoadingTask } from './support/transcript-loading.js'

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

const openAgent = async (page: Page, id: string) =>
  page.evaluate((target) => {
    window.location.hash = `#agents/${target}`
  }, id)

test('a phone back from the background shows what was missed at once, at the newest row', async ({ page }) => {
  const agent = await seedLoadingTask(unique('Phone background agent'))
  await page.goto(`/#agents/${agent.id}`)
  await expect(transcript(page).getByText(agent.reply)).toBeVisible()
  const before = await shownRows(page)

  await hidePage(page)
  const last = await addMissedRows(agent.id)
  const frames = await recordFrames(page)
  await showPage(page)
  await expect(transcript(page).getByText(last)).toBeInViewport()
  await page.evaluate(async () => new Promise((resolve) => requestAnimationFrame(resolve)))
  expectOneStep(await frames(), before, before + MISSED_ROWS)
})

test('a phone switching back to an agent shows what it wrote meanwhile at once', async ({ page }) => {
  const away = await seedLoadingTask(unique('Phone away agent'))
  const other = await seedLoadingTask(unique('Phone other agent'))
  await page.goto(`/#agents/${away.id}`)
  await expect(transcript(page).getByText(away.reply)).toBeVisible()
  const before = await shownRows(page)

  await openAgent(page, other.id)
  await expect(transcript(page).getByText(other.reply)).toBeVisible()
  const last = await addMissedRows(away.id)

  const frames = await recordFrames(page)
  await openAgent(page, away.id)
  await expect(transcript(page).getByText(last)).toBeInViewport()
  await page.evaluate(async () => new Promise((resolve) => requestAnimationFrame(resolve)))
  expectOneStep(await frames(), before, before + MISSED_ROWS)
})
