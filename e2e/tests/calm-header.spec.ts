import type { Page } from '@playwright/test'
import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { agentHeader, expectNoOverlap, moreRows, pickMore, shootHeader } from './support/calm-header.js'
import { tokenColour } from './support/calm-layout.js'
import { agentPanel, expectTab } from './support/calm-panel.js'
import { seedChangeRequest } from './support/change-requests.js'
import { apiData, expect, test } from './support/fixtures.js'
import { sidebarButton } from './support/frame.js'
import { linkManyPrs, MANY_PRS, mockManyStatuses } from './support/many-prs.js'
import { seedManySubagents } from './support/many-subagents.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { resetThemes } from './support/themes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const LONG_TITLE = `Calm header ${'with a title long enough to run past any header width '.repeat(3)}`
const groupChat = (page: Page) => page.getByRole('complementary', { name: 'Group chat' })

/** An agent that asks for a host, with every fixture PR linked and their statuses served. */
async function busyAgent(page: Page, prs = MANY_PRS): Promise<string> {
  const change = { kind: 'allow_host', host: '*.header.example.com', port: 443 }
  const { taskId } = await seedChangeRequest(change, 'Asks for access to *.header.example.com:443')
  await linkManyPrs(taskId, prs)
  await mockManyStatuses(page, prs)
  return taskId
}

test('with the Calm layout off the agent header keeps its rows, its tint and its buttons', async ({ page }) => {
  const id = await busyAgent(page)
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('button', { name: 'Find in this chat' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Pin', exact: true })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Rename agent' })).toBeVisible()
  await expect(main.getByRole('button', { name: /^Answer 1 request/ })).toContainText('1 request')
  await expect(main.getByRole('button', { name: /^\+\d+ more$/ })).toBeVisible()
  await expect(main.getByTestId('fix-ci-all')).toBeVisible()
  await expect(main.locator('.agent-tint').first()).toBeVisible()
  await expect(main.locator('[data-pr-chip]')).toHaveCount(0)
  await expect(main.getByRole('button', { name: 'More actions' })).toHaveCount(0)
})

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('the header is one row: name and state phrase, then the PR, tools and the cog', async ({ page }) => {
    const id = await busyAgent(page)
    await page.goto(`/#agents/${id}`)
    const header = agentHeader(page)
    expect((await header.boundingBox())?.height).toBe(54)
    await expect(header.locator('.agent-tint')).toHaveCount(0)
    await expect(page.getByRole('main').locator('.agent-tint')).toHaveCount(0)
    await expect(header.locator('[data-status-mark="blocked"]')).toHaveText('1 request')
    await expect(header.locator('[data-slot="crumb"] > svg')).toHaveCount(0)
    await expect(header.locator('[data-status-mark] [data-glyph="blocked"]')).toHaveCSS(
      'color',
      await tokenColour(page, '--attention'),
    )
    await expect(header).not.toContainText('Asks for access')
    await expect(header.getByTestId('fix-ci-all')).toHaveCount(0)

    const requests = header.getByRole('button', { name: 'Answer 1 request' })
    await expect(requests.locator('[data-glyph="blocked"]')).toBeVisible()
    await expect(requests).toHaveText('1 request')
    await requests.click()
    await expect(agentPanel(page)).toHaveAttribute('data-agent-panel', 'requests')
    await expect(requests).toHaveAttribute('aria-pressed', 'true')

    await expect(header.getByRole('button', { name: 'Files', exact: true })).toBeVisible()
    await expect(header.getByRole('button', { name: 'Terminal', exact: true })).toBeVisible()
    await expect(header.getByRole('button', { name: 'Agent settings' })).toBeVisible()
  })

  test('the PR mark shows the current PR, red for failing checks; +N opens every PR with Fix CI', async ({ page }) => {
    const id = await busyAgent(page)
    await page.goto(`/#agents/${id}`)
    const prs = agentHeader(page).getByRole('group', { name: 'Pull requests' })
    const chip = prs.locator('[data-pr-chip]')
    await expect(chip).toHaveCount(1)
    await expect(chip).toHaveText(`#${String(MANY_PRS)}`)
    await expect(chip).toHaveAttribute('data-pr-state', '1 failing')
    await expect(chip).toHaveAccessibleName(`Pull request many #${String(MANY_PRS)}, 1 failing`)
    await expect(chip).toHaveCSS('color', await tokenColour(page, '--destructive'))
    const more = prs.getByRole('button', { name: `${String(MANY_PRS - 1)} more pull requests` })
    await expect(more).toHaveText(`+${String(MANY_PRS - 1)}`)

    await more.click()
    const list = page.getByRole('dialog', { name: `Linked PRs (${String(MANY_PRS)})` })
    await expect(list).toBeVisible()
    await expect(list.getByTestId('fix-ci-all')).toBeVisible()
    await expect(list.getByRole('textbox', { name: 'Filter linked PRs' })).toBeFocused()
    await list.getByRole('textbox', { name: 'Filter linked PRs' }).fill('149')
    await expect(list.getByRole('listitem', { name: /many#149/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)

    await chip.click()
    await expect(list).toBeVisible()
    await list.getByRole('button', { name: 'Link PR' }).click()
    await expect(list.getByRole('textbox').first()).toBeVisible()
  })

  test('every other classic header control is in More: find, processes, pin, rename, link and mods', async ({
    page,
    request,
  }) => {
    const id = await seedManySubagents('Calm header subagents', 3)
    await page.goto(`/#agents/${id}`)
    const header = agentHeader(page)
    await expect(header.locator('[data-status-mark]')).toBeVisible()
    const rows = await moreRows(page)
    expect(rows).toEqual(expect.arrayContaining(['Open in grid', 'Find in this chat', 'Processes', 'Pin', 'Rename']))
    expect(rows.some((row) => row.startsWith('Subagents'))).toBe(true)
    expect(rows).toContain('Link PR')
    expect(rows).not.toContain('Files')

    await pickMore(page, /^Subagents/)
    const subagents = page.getByRole('dialog', { name: 'Subagents' })
    await expect(subagents).toContainText('3 subagents')
    await page.keyboard.press('Escape')
    await expect(subagents).toHaveCount(0)

    await pickMore(page, 'Find in this chat')
    await expect(page.getByTestId('chat-find')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('chat-find')).toHaveCount(0)
    await page.getByRole('main').getByRole('region', { name: 'Transcript' }).click()
    await page.keyboard.press('Control+f')
    await expect(page.getByTestId('chat-find')).toBeVisible()
    await page.keyboard.press('Escape')

    await pickMore(page, 'Processes')
    await expectTab(page, 'Processes')

    await pickMore(page, 'Pin')
    await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).pinned).toBe(true)
    expect(await moreRows(page)).toContain('Unpin')

    await pickMore(page, 'Rename')
    await expect(header.getByRole('textbox', { name: 'Agent name' })).toBeFocused()
    await page.keyboard.press('Escape')
    await header.locator('h2').hover()
    await expect(header.getByRole('button', { name: 'Rename agent' })).toBeVisible()

    await pickMore(page, 'Link PR')
    await expect(page.getByRole('dialog', { name: 'Link PR' })).toBeVisible()
  })

  test('the group chat opens from the icon row, docked in the panel slot, and left the sky bar', async ({ page }) => {
    const id = await seedIdleAgent('Calm header group chat')
    await page.goto(`/#agents/${id}`)
    await expect(page.getByRole('banner').getByRole('button', { name: /^Group chat/ })).toHaveCount(0)
    const tool = sidebarButton(page, 'Group chat')
    await expect(tool).toHaveAttribute('aria-pressed', 'false')
    await expect(tool).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+L')
    await tool.click()
    await expect(groupChat(page)).toBeVisible()
    await expect(tool).toHaveAttribute('aria-pressed', 'true')
    await expect(tool.locator('[data-current-mark]')).toBeVisible()
    const chat = await groupChat(page).boundingBox()
    const head = await agentHeader(page).boundingBox()
    expect(chat?.y ?? 0).toBeGreaterThanOrEqual((head?.y ?? 0) + (head?.height ?? 0) - 1)
    await tool.click()
    await expect(groupChat(page)).toHaveCount(0)
  })

  for (const width of [1280, 1440, 1920]) {
    test(`at ${String(width)} px a long title and many PRs never overlap the header's parts`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const id = await busyAgent(page)
      expect((await page.request.patch(`/api/tasks/${id}`, { data: { title: LONG_TITLE } })).ok()).toBe(true)
      await page.goto(`/#agents/${id}`)
      const header = agentHeader(page)
      await expect(header.locator('h2')).toHaveText(LONG_TITLE.trim())
      await expect(header.locator('[data-pr-chip]')).toBeVisible()
      await expectNoOverlap(header, `${String(width)} px`)
      await header.getByRole('button', { name: 'Files', exact: true }).click()
      await expectTab(page, 'Files')
      await expectNoOverlap(header, `${String(width)} px with the panel open`)
    })
  }

  test('the Calm header in each bundled theme, dark and light, at 1280 px with the panel open', async ({
    page,
    request,
  }, info) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1280, height: 800 })
    const id = await busyAgent(page)
    expect((await request.patch(`/api/tasks/${id}`, { data: { title: LONG_TITLE } })).ok()).toBe(true)
    const ready = async (shown: Page) => {
      await expect(agentHeader(shown).locator('[data-pr-chip]')).toHaveAttribute('data-pr-state', /failing/)
      await agentHeader(shown).getByRole('button', { name: 'Files', exact: true }).click()
      await expectTab(shown, 'Files')
    }
    try {
      expect(await shootHeader(page, request, info, { id, device: 'desktop', ready })).toBe(6)
    } finally {
      await resetThemes(request)
    }
  })
})
