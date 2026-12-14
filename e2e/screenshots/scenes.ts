import type { Page } from '@playwright/test'
import { changedFile, diffCard } from '../tests/support/calm-diff.js'
import { agentHeader } from '../tests/support/calm-header.js'
import { agentPanel, expectTab } from '../tests/support/calm-panel.js'
import { expect } from '../tests/support/fixtures.js'
import { AGENTS } from './seed.js'

const main = (page: Page) => page.getByRole('main')

async function openAgent(page: Page, id: string, title: string): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await expect(main(page).getByRole('heading', { name: title }).first()).toBeVisible()
}

/** The checkout agent's page with its drawer on Diff, showing the retry it wrote. */
export async function agentDiff(page: Page): Promise<void> {
  await openAgent(page, AGENTS.checkout, 'Retry card captures on gateway timeouts')
  await agentHeader(page).getByRole('button', { name: 'Diff', exact: true }).click()
  await expectTab(page, 'Diff')
  const file = 'src/checkout/capture.ts'
  await changedFile(page, file).click()
  await expect(diffCard(page, file)).toContainText('GatewayTimeout')
  await expect(agentPanel(page)).toBeVisible()
}

export async function home(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#home')
  await expect(main(page).getByRole('heading', { name: 'Home' })).toBeVisible()
  await expect(main(page).getByRole('complementary', { name: 'Metrics' }).getByText('Sweep flaky tests')).toBeVisible()
}

/** Every request that waits on you: a merge in plain words, an apply, and a question. */
export async function requests(page: Page): Promise<void> {
  await page.goto('/#requests')
  await expect(main(page).getByText('Merge acme/docs#61 by squash').first()).toBeVisible()
  await expect(main(page).getByText('Allow Bash?').first()).toBeVisible()
}

export async function phoneEa(page: Page): Promise<void> {
  await page.goto('/#ea')
  await expect(main(page).getByText('Tell the cart agent to take the second fix.')).toBeVisible()
  await expect(main(page).getByText(/rolled back: health check failed/)).toHaveCount(1)
}

export async function phoneList(page: Page): Promise<void> {
  await page.goto('/#agents')
  await expect(main(page).getByRole('region', { name: 'Needs you' })).toBeVisible()
}

export async function phonePermission(page: Page): Promise<void> {
  await openAgent(page, AGENTS.infra, 'Upgrade staging Postgres to 17')
  await expect(page.getByText('Allow Bash?')).toBeVisible()
}

/** The docs agent's merge on a phone, in plain words with Yes and No. */
export async function phoneRequest(page: Page): Promise<void> {
  await openAgent(page, AGENTS.guide, 'Write the v2 migration guide')
  const words = main(page).getByText('Merge acme/docs#61 by squash').filter({ visible: true }).first()
  await expect(words).toBeVisible()
  await words.evaluate((element) => {
    let box = element.parentElement
    while (box !== null && !(box.scrollHeight > box.clientHeight && getComputedStyle(box).overflowY !== 'visible')) {
      box = box.parentElement
    }
    box?.scrollBy(0, -120)
  })
}

export async function channels(page: Page): Promise<void> {
  await page.goto('/#settings/channels')
  await expect(main(page).getByText('Payments provider status').first()).toBeVisible()
  await main(page).getByRole('button', { name: 'Payments provider status activity' }).click()
  await expect(
    main(page)
      .getByText(/Card authorisation: degraded performance/)
      .first(),
  ).toBeVisible()
}
