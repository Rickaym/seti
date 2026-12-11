import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { fontOf, startCalm, tokenColour } from './support/calm-layout.js'
import { FAIL_PROMPT } from './support/fake-claude.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { seedAgent } from './support/share-target.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, allowedConsoleErrors: [/Seti could not render Context/] })

const radius = async (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)
const palette = (page: Page) => page.getByRole('dialog', { name: 'Search Seti' })
const guide = (page: Page) => page.getByRole('dialog', { name: 'Shortcuts' })
const archiveDialog = (page: Page) => page.getByRole('dialog', { name: 'Archive agent' })

async function askToArchive(page: Page, title: string): Promise<Locator> {
  await page.goto(`/#agents/${await seedAgent(title)}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click()
  await expect(archiveDialog(page)).toBeVisible()
  return archiveDialog(page)
}

async function failAgent(request: APIRequestContext, title: string): Promise<void> {
  const response = await request.post('/api/tasks', {
    data: { title, prompt: `Please ${FAIL_PROMPT} rate limit reached ${title}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('error')
}

const brokenContext = async (page: Page) =>
  page.route(/\/api\/context\/packs$/, async (route) => {
    const pack = { id: 'p1', name: 'Broken', description: '', body: null, kind: 'reference', builtin: false }
    await route.fulfill({ json: { data: [pack] } })
  })

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('the palette is a rounded card with plain group names and keys drawn as caps', async ({ page }) => {
    await page.goto('/#home')
    await page.keyboard.press('Control+k')
    await expect(palette(page)).toBeVisible()
    expect(await radius(palette(page))).toBe('18px')
    const heading = palette(page).locator('[cmdk-group-heading]').first()
    await expect(heading).toHaveCSS('text-transform', 'none')
    const key = palette(page).locator('kbd').filter({ hasText: 'Enter' })
    expect(await radius(key)).toBe('5px')
    await page.keyboard.type('Settings')
    await page.keyboard.press('Enter')
    await expect(palette(page)).toHaveCount(0)
    await expect(page).toHaveURL(/#settings/)
  })

  test('a confirm dialog names its consequence, keeps Archive neutral and sits its buttons on a strip', async ({
    page,
  }) => {
    const dialog = await askToArchive(page, unique('Calm archive'))
    expect(await radius(dialog)).toBe('18px')
    await expect(dialog).toContainText('leaves the agent list')
    const footer = dialog.locator('[data-slot="dialog-footer"]')
    await expect(footer).toHaveCSS('background-color', await tokenColour(page, '--sidebar'))
    const archive = dialog.getByRole('button', { name: 'Archive', exact: true })
    await expect(archive).toHaveCSS('background-color', await tokenColour(page, '--primary'))
    expect(await radius(archive)).toBe('10px')
    expect(await fontOf(dialog.getByRole('heading', { name: 'Archive agent' }))).toContain('Instrument Sans')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
  })

  test('the shortcuts guide opens as a dialog with each key as its own cap', async ({ page }) => {
    await page.goto('/#home')
    await page.keyboard.press('Control+Slash')
    await expect(guide(page)).toBeVisible()
    const anywhere = guide(page).getByRole('region', { name: 'Anywhere' })
    const palettePair = anywhere.locator('div').filter({ hasText: 'Command palette' })
    await expect(palettePair.locator('kbd')).toHaveText(['Ctrl', 'K'])
    expect(await radius(palettePair.locator('kbd').first())).toBe('5px')
    expect(await fontOf(anywhere)).toContain('Instrument Sans')
    await page.keyboard.press('Escape')
    await expect(guide(page)).toHaveCount(0)
  })

  test.describe('with failure toasts on', () => {
    test.use({ failureToasts: true })

    test('a failure toast is a rounded card with a failure edge and stays until dismissed', async ({
      page,
      request,
    }) => {
      await page.clock.install()
      await page.goto('/#context')
      const title = unique('Calm toast')
      await failAgent(request, title)
      const toast = toasts(page).filter({ hasText: title })
      await expect(toast).toBeVisible()
      expect(await radius(toast)).toBe('14px')
      const edge = await toast.evaluate((el) => getComputedStyle(el).borderTopColor)
      expect(edge).not.toBe(await tokenColour(page, '--input'))
      await page.clock.fastForward(6000)
      await expect(toast).toBeVisible()
      await toast.getByRole('button', { name: 'Dismiss' }).click()
      await expect(toast).toHaveCount(0)
    })
  })

  test('a crashed view is centred under a failure tile with a way to reload it', async ({ page }) => {
    await brokenContext(page)
    await page.goto('/#context')
    const alert = page.getByRole('main').getByRole('alert')
    await expect(alert).toContainText('Context could not be shown.')
    const reload = alert.getByRole('button', { name: 'Reload this panel' })
    expect(await radius(reload)).toBe('10px')
    await expect(alert.locator('p').first()).toHaveCSS('text-align', 'center')
  })
})

test.describe('signed out', () => {
  test.use({ extraHTTPHeaders: {}, allowedHttpStatuses: [401] })

  test('the Calm sign-in page is a column under the wordmark with a serif title and no sky bar', async ({ page }) => {
    await startCalm(page)
    await page.goto('/')
    const title = page.getByRole('heading', { name: 'Sign in to Seti' })
    await expect(title).toBeVisible()
    expect(await fontOf(title)).toContain('Source Serif 4')
    await expect(page.getByRole('banner')).toHaveCount(0)
    await expect(page.locator('[data-slot="card"]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  })

  test('with the Calm layout off the sign-in page keeps its card', async ({ page }) => {
    await page.goto('/')
    const title = page.getByRole('heading', { name: 'Sign in to Seti' })
    await expect(title).toBeVisible()
    await expect(title).toHaveCSS('font-size', '16px')
    await expect(page.locator('[data-slot="card"]')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  })
})

test('with the Calm layout off the palette, dialogs, guide and crash view keep their square look', async ({ page }) => {
  await page.goto('/#home')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await page.keyboard.press('Control+k')
  expect(await radius(palette(page))).toBe('0px')
  await expect(palette(page).locator('[cmdk-group-heading]').first()).toHaveCSS('text-transform', 'uppercase')
  await page.keyboard.press('Escape')

  const dialog = await askToArchive(page, unique('Classic archive'))
  expect(await radius(dialog)).toBe('0px')
  await expect(dialog.locator('[data-slot="dialog-footer"]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await page.keyboard.press('Control+Slash')
  const anywhere = page.getByRole('dialog', { name: 'Shortcuts' }).getByRole('region', { name: 'Anywhere' })
  await expect(anywhere.locator('kbd').first()).toHaveText('Ctrl+K')
  await page.keyboard.press('Escape')

  await brokenContext(page)
  await page.goto('/#context')
  const alert = page.getByRole('main').getByRole('alert')
  await expect(alert.locator('p').first()).toHaveCSS('text-align', 'start')
})
