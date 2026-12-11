import type { Page } from '@playwright/test'
import type { ContextPack } from '@seti/shared'
import { fontOf, tokenColour } from './support/calm-layout.js'
import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { contextRegion } from './support/frame.js'
import { proposeAsAgent } from './support/knowledge.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { seedAgent, shareToSeti, underServiceWorker } from './support/share-target.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const main = (page: Page) => page.getByRole('main')
const note = (page: Page, title: string) => main(page).getByRole('article', { name: `Note: ${title}` })

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('Context lists roles, packs and knowledge in the sidebar, and a role is written in the page', async ({
    page,
    request,
  }) => {
    const name = unique('Calm role')
    await page.goto('/#context')
    await expect(sidebar(page).getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    const sections = sidebar(page).locator('section[aria-label]')
    await expect(sections.first()).toHaveAttribute('aria-label', 'Roles')
    await expect(sections.nth(1)).toHaveAttribute('aria-label', 'Context packs')
    await expect(sections.nth(2)).toHaveAttribute('aria-label', 'Knowledge')
    await expect(main(page).getByRole('region', { name: 'Roles' })).toHaveCount(0)

    const guide = contextRegion(page, 'Context packs').getByRole('button', { name: /^Seti guide/ })
    await guide.click()
    await expect(guide).toHaveAttribute('aria-current', 'page')
    const title = main(page).getByRole('heading', { name: 'Seti guide', level: 2 })
    expect(await fontOf(title)).toContain('Source Serif 4')
    await expect(main(page).locator('.sticky').first()).toContainText('Context')

    await contextRegion(page, 'Roles').getByRole('button', { name: 'New role' }).click()
    await main(page).getByLabel('Name', { exact: true }).fill(name)
    const body = main(page).getByLabel('Role content')
    await expect(body).toHaveCSS('border-top-left-radius', '14px')
    await body.fill('Reviews pull requests and reports in one line.')
    await main(page).getByRole('button', { name: 'Save' }).click()
    await expect(toasts(page).filter({ hasText: 'Saved' })).toBeVisible()
    await expect(contextRegion(page, 'Roles').getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible()
    const saved = (await apiData<ContextPack[]>(request, '/context/packs')).find((pack) => pack.name === name)
    expect(saved?.kind).toBe('role')
    if (saved !== undefined) {
      expect((await request.delete(`/api/context/packs/${saved.id}`)).ok()).toBe(true)
    }
  })

  test('a knowledge proposal is a rounded card with Approve, Edit then approve and Reject', async ({
    page,
    request,
  }) => {
    const kept = unique('Snapshot before upgrades')
    const dropped = unique('Skip the snapshot')
    await proposeAsAgent(request, kept)
    await proposeAsAgent(request, dropped)
    await page.goto('/#context')
    await contextRegion(page, 'Knowledge').getByRole('button').click()
    await expect(page).toHaveURL(/#context\/knowledge:proposed$/)
    await expect(main(page).getByRole('heading', { name: 'Knowledge', level: 2 })).toBeVisible()

    const card = note(page, kept)
    await expect(card).toHaveCSS('border-top-left-radius', '16px')
    const approve = card.getByRole('button', { name: 'Approve', exact: true })
    await expect(approve).toHaveCSS('background-color', await tokenColour(page, '--primary'))
    expect(await tokenColour(page, '--primary')).not.toBe(await tokenColour(page, '--attention'))

    await card.getByRole('button', { name: 'Edit, then approve' }).click()
    await card.getByLabel('Title').fill(`${kept} first`)
    await card.getByRole('button', { name: 'Approve' }).click()
    await expect(toasts(page).filter({ hasText: 'Approved' })).toBeVisible()
    await expect(card).toHaveCount(0)

    await note(page, dropped).getByRole('button', { name: 'Reject' }).click()
    await expect(toasts(page).filter({ hasText: 'Rejected' })).toBeVisible()
    await main(page).getByRole('tab', { name: 'Approved' }).click()
    await expect(note(page, `${kept} first`)).toBeVisible()
  })

  test('the Dreams log is a page with rounded figures and a card per night', async ({ page, request }) => {
    const id = await idleAgent(request)
    await dreamNow(request)
    await dreamt(request, id)
    await openDreams(page)
    const title = main(page).getByRole('heading', { name: 'Dreams', level: 2 })
    expect(await fontOf(title)).toContain('Source Serif 4')
    const results = main(page).getByRole('region', { name: 'Results' })
    const figures = results.locator(':scope > div')
    await expect(figures).toHaveCount(4)
    await expect(figures.first()).toHaveCSS('border-top-left-radius', '14px')
    const [first, last] = [await figures.first().boundingBox(), await figures.last().boundingBox()]
    expect(Math.round(first?.y ?? 0)).toBe(Math.round(last?.y ?? 1))
    const night = main(page).getByRole('region', { name: 'Nights' }).locator('details').first()
    await expect(night).toHaveCSS('border-top-left-radius', '16px')
    await main(page).getByRole('button', { name: 'Dream now' }).click()
    await expect(main(page).getByText(/Dreaming \d+ agents, one after another/)).toBeVisible()
  })
})

test.describe('sharing into Seti in the Calm layout', () => {
  test.use({ layout: 'calm', serviceWorkers: 'allow' })

  test('the share page reads as a page and sends to the picked agent', async ({ page }) => {
    const title = unique('Calm share agent')
    const id = await seedAgent(title)
    await underServiceWorker(page)
    await shareToSeti(page, { title: 'Gateway incident report', url: 'https://status.example.com/incidents/2291' })
    await expect(main(page).getByRole('heading', { name: 'Share with an agent' })).toBeVisible()
    const picker = main(page).getByRole('region', { name: 'Send to' })
    await expect(picker).toHaveCSS('border-top-left-radius', '16px')
    await picker.getByRole('radio', { name: new RegExp(title) }).click()
    await main(page).getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
  })
})

test('with the Calm layout off, Context, Knowledge and Dreams keep their classic look', async ({ page, request }) => {
  test.slow()
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await proposeAsAgent(request, unique('Classic note'))
  await page.goto('/#context/knowledge:proposed')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await expect(sidebar(page).getByRole('button', { name: 'Back', exact: true })).toHaveCount(0)
  await expect(main(page).getByRole('region', { name: 'Roles' })).toBeVisible()
  const card = main(page).getByRole('article').first()
  await expect(card).toHaveCSS('border-top-left-radius', '0px')
  await expect(card.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await expect(main(page).locator('[data-slot="settings-page"]')).toHaveCount(0)

  await openDreams(page)
  await expect(main(page).getByRole('heading', { name: 'Dreams', level: 1 })).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'Results' }).locator(':scope > div').first()).toHaveCSS(
    'border-top-left-radius',
    '8px',
  )
  await expect(main(page).locator('[data-slot="settings-page"]')).toHaveCount(0)
})
