import { fontOf } from './support/calm-layout.js'
import { classicSwitch, lookMarks, seedClassicAgent, switchClassic } from './support/classic-look.js'
import { expect, test, unique } from './support/fixtures.js'
import { resetThemes } from './support/themes.js'

test.afterEach(async ({ request }) => {
  await resetThemes(request)
})

const SHOWN_KEY = 'seti-ui-theme-shown'

test('the Classic look draws mono type, square edges, boxes and stripes, and off restores Calm', async ({ page }) => {
  const id = await seedClassicAgent(unique('Classic chat'))
  await page.goto(`/#agents/${id}`)
  const calm = await lookMarks(page, id)
  expect(calm['main section[aria-label="Transcript"] > div max-width']).toBe('720px')
  expect(calm['Files words']).toBe('')

  await switchClassic(page, true)
  await expect(classicSwitch(page)).toBeVisible()
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  await expect(main.locator('[data-own-bubble]').first()).toBeVisible()
  expect(await fontOf(main.locator('[data-own-bubble]').first())).toContain('JetBrains Mono')
  const classic = await lookMarks(page, id)
  expect(classic).toMatchObject({
    '[data-testid="message-box"] border-radius': '0px',
    '[data-own-bubble] margin-left': '0px',
    '[data-own-bubble] border-top-width': '1px',
    '[data-own-bubble] border-radius': '0px',
    'main section[aria-label="Transcript"] > div max-width': 'none',
    'main [data-slot="agent-header"] span[data-status-mark] text-transform': 'uppercase',
    'Files words': 'Files',
  })
  expect(classic['html font-family']).toContain('JetBrains Mono')
  const row = `[data-task-id="${id}"] [data-agent-row]`
  expect(classic[`${row} border-radius`]).toBe('0px')
  expect(classic[`${row} border-bottom-width`]).toBe('1px')
  expect(classic[`${row} box-shadow`]).toContain('inset')
  for (const name of ['Files', 'Diff', 'Terminal']) {
    await expect(main.getByRole('button', { name, exact: true })).toHaveText(name)
  }
  const bubble = await main.locator('[data-own-bubble]').first().boundingBox()
  const column = await main.locator('section[aria-label="Transcript"] > div').boundingBox()
  expect(bubble?.width ?? 0).toBeGreaterThan((column?.width ?? 0) - 48)

  await page.evaluate((key) => {
    localStorage.removeItem(key)
  }, SHOWN_KEY)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-look', 'classic')

  await switchClassic(page, false)
  await page.goto(`/#agents/${id}`)
  expect(await lookMarks(page, id)).toEqual(calm)
})

test('the Classic look keeps a mod theme its colours and gives Default its first blue', async ({ page }) => {
  await switchClassic(page, true)
  const themes = page.getByRole('main').getByRole('group', { name: 'Theme' })
  const primary = async () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary'))
  const classicDefault = await primary()
  await themes.getByRole('button', { name: 'Claude', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'claude-theme.claude')
  await expect(page.locator('html')).toHaveAttribute('data-look', 'classic')
  const claude = await primary()
  await switchClassic(page, false)
  expect(await primary(), 'a mod theme keeps its colours under the look').toBe(claude)
  await themes.getByRole('button', { name: 'Default', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'default')
  expect(await primary(), 'Default is warm without the look').not.toBe(classicDefault)
})
