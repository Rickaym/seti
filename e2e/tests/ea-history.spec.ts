import {
  historyInFlight,
  historyRequests,
  openEaPage,
  scrollToOldest,
  seedLongChat,
  turnText,
} from './support/ea-history.js'
import { expect, test } from './support/fixtures.js'

const TURNS = 400
/** Past the time a page just loaded counts as current, so coming back checks for newer turns. */
const PAST_FRESH_MS = 2500

test.afterEach(async ({ request }) => {
  await request.delete('/api/ea/history')
})

test('a long EA chat opens on its newest page with one request and loads older turns on scroll', async ({
  page,
  request,
}) => {
  await seedLongChat(request, TURNS)
  const sent = historyRequests(page)
  const transcript = await openEaPage(page)

  await expect(transcript.getByText(turnText(TURNS - 1), { exact: true })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('Nothing said yet')
  expect(await transcript.locator('[data-message-id]').count()).toBeLessThanOrEqual(50)
  await expect(transcript.getByText(turnText(0), { exact: true })).toHaveCount(0)
  expect(sent).toEqual(['?limit=50'])

  await scrollToOldest(transcript, turnText(0))
  expect(sent.slice(1).every((query) => /^\?limit=100&before=\d+$/.test(query))).toBe(true)
  await expect(transcript.locator('[data-message-id]')).toHaveCount(TURNS)
  await expect(page.getByRole('button', { name: 'Load earlier' })).toHaveCount(0)
})

test('leaving the EA page and coming back shows the chat at once and checks it once', async ({ page, request }) => {
  await seedLongChat(request, 120)
  await page.clock.install()
  const inFlight = historyInFlight(page)
  const transcript = await openEaPage(page)
  await expect(transcript.getByText(turnText(119), { exact: true })).toBeVisible()
  let loadAgents: () => void = () => undefined
  const agentsHeld = new Promise<void>((resolve) => {
    loadAgents = resolve
  })
  await page.route('**/assets/TasksPanel-*.js', async (route) => {
    await agentsHeld
    await route.continue()
  })
  await page.evaluate(() => {
    window.location.hash = '#agents'
  })
  await expect(transcript).toHaveCount(0)
  await expect.poll(inFlight).toBe(0)

  const sent: string[] = []
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/ea/history**', async (route) => {
    sent.push(new URL(route.request().url()).search)
    await held
    await route.continue()
  })
  await page.clock.fastForward(PAST_FRESH_MS)
  await page.evaluate(() => {
    window.location.hash = '#ea'
  })
  await expect(transcript.getByText(turnText(119), { exact: true })).toBeVisible()
  await expect.poll(() => sent).toEqual(['?limit=50'])
  release()
  loadAgents()
  await expect(transcript.getByText(turnText(119), { exact: true })).toBeVisible()
})
