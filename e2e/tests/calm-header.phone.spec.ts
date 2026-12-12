import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { agentHeader, shootHeader } from './support/calm-header.js'
import { tokenColour } from './support/calm-layout.js'
import { agentPanel, expectTab } from './support/calm-panel.js'
import { seedChangeRequest } from './support/change-requests.js'
import { expect, test } from './support/fixtures.js'
import { menuButton, menuItem } from './support/frame.js'
import { linkManyPrs, MANY_PRS, mockManyStatuses } from './support/many-prs.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { resetThemes } from './support/themes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const actions = (page: Page) => page.getByRole('dialog', { name: 'Agent actions' })

async function openActions(page: Page): Promise<void> {
  await agentHeader(page).getByRole('button', { name: 'More actions' }).tap()
  await expect(actions(page)).toBeVisible()
}

/** An idle agent with every fixture PR linked and their statuses served. */
async function agentWithPrs(page: Page, title: string): Promise<string> {
  const id = await seedIdleAgent(title)
  await linkManyPrs(id)
  await mockManyStatuses(page)
  return id
}

test('with the Calm layout off the phone header keeps its arrow, its red badge and its PR button', async ({ page }) => {
  const { taskId } = await seedChangeRequest(
    { kind: 'allow_host', host: '*.phone.example.com', port: 443 },
    'Asks for access to *.phone.example.com:443',
  )
  await page.goto(`/#agents/${taskId}`)
  const header = agentHeader(page)
  await expect(header.getByRole('button', { name: 'Back to agents' })).toBeVisible()
  await expect(header.getByTestId('needs-you-badge')).toBeVisible()
  await expect(header.getByTestId('prs-button')).toBeVisible()
  await expect(header.getByRole('button', { name: 'Panel' })).toHaveCount(0)
})

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('the header shows Back with the one count, the name over its state, panel, cog and More', async ({ page }) => {
    const { taskId } = await seedChangeRequest(
      { kind: 'allow_host', host: '*.phone.example.com', port: 443 },
      'Asks for access to *.phone.example.com:443',
    )
    await page.goto(`/#agents/${taskId}`)
    const header = agentHeader(page)
    expect((await header.boundingBox())?.height).toBe(56)
    const back = header.getByRole('button', { name: 'Back to agents' })
    await expect(back.locator('[data-glyph="blocked"]')).toHaveCSS('color', await tokenColour(page, '--attention'))
    await expect(header).toContainText('Needs you')
    await expect(header).not.toContainText('Asks for access')
    await expect(header.getByRole('button', { name: 'Agent settings' })).toBeVisible()
    await expect(header.getByRole('button', { name: 'Answer 1 request' })).toHaveText('')
    await expectFitsPhone(page, 'the Calm phone header')

    await header.getByRole('button', { name: 'Answer 1 request' }).tap()
    await expect(agentPanel(page)).toHaveAttribute('data-agent-panel', 'requests')
    await agentPanel(page).getByRole('button', { name: 'Back to the chat' }).tap()
    await expect(agentPanel(page)).toHaveCount(0)

    await header.getByRole('button', { name: 'Panel' }).tap()
    await expectTab(page, 'Files')
    await agentPanel(page).getByRole('button', { name: 'Back to the chat' }).tap()

    await openActions(page)
    for (const name of ['Find in this chat', 'Processes', 'Pin', 'Rename', 'Pull requests']) {
      await expect(actions(page).getByRole('button', { name, exact: true })).toBeVisible()
    }
  })

  test('the second line is the current PR with its checks, opening every PR with Fix CI', async ({ page }) => {
    const id = await agentWithPrs(page, 'Calm phone PRs')
    await page.goto(`/#agents/${id}`)
    const chip = agentHeader(page).locator('[data-pr-chip]')
    await expect(chip).toHaveText(`#${String(MANY_PRS)}`)
    await expect(chip).toHaveAttribute('data-pr-state', '1 failing')
    await expect(chip).toHaveCSS('color', await tokenColour(page, '--destructive'))
    await expectFitsPhone(page, 'the PR line')
    await chip.tap()
    const sheet = page.getByRole('dialog', { name: `Linked PRs (${String(MANY_PRS)})` })
    await expect(sheet).toBeVisible()
    await expect(sheet.getByTestId('fix-ci-all')).toBeVisible()
    await sheet.getByRole('button', { name: 'Close linked PRs' }).tap()
    await expect(sheet).toHaveCount(0)

    await openActions(page)
    await actions(page).getByRole('button', { name: 'Pull requests' }).tap()
    await expect(sheet).toBeVisible()
  })

  test('the group chat is a tile of More, with its unread count place, and opens over the page', async ({ page }) => {
    await page.goto('/#home')
    await menuButton(page).tap()
    const tile = menuItem(page, 'Group chat')
    await expect(tile).toBeVisible()
    await expect(tile).toHaveAttribute('aria-pressed', 'false')
    await tile.tap()
    await expect(page.getByRole('dialog', { name: 'Group chat' })).toBeVisible()
  })

  test('the Calm phone header in each bundled theme, dark and light', async ({ page, request }, info) => {
    test.setTimeout(120_000)
    const id = await agentWithPrs(page, 'Calm phone header theme')
    const ready = async (shown: Page) => {
      await expect(agentHeader(shown).locator('[data-pr-chip]')).toHaveAttribute('data-pr-state', /failing/)
    }
    try {
      expect(await shootHeader(page, request, info, { id, device: 'phone', ready })).toBe(6)
    } finally {
      await resetThemes(request)
    }
  })
})
