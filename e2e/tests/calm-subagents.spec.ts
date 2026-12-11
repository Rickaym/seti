import { agentHeader } from './support/calm-header.js'
import { tokenColour } from './support/calm-layout.js'
import { openArchived, seedFanOut } from './support/calm-subagents.js'
import { expect, test } from './support/fixtures.js'
import { FANOUT } from './support/subtasks.js'

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('a subagent opens in the agent header row, its parents as the crumb and its state a shape', async ({ page }) => {
    const { id, title } = await seedFanOut()
    await page.goto(`/#agents/${id}/sub/${FANOUT.nested.id}`)
    const header = agentHeader(page)
    await expect(header.getByRole('heading', { name: FANOUT.nested.description })).toBeVisible()
    const mark = header.locator('[data-status-mark="completed"]')
    await expect(mark).toHaveText('Done')
    await expect(mark.locator('[data-glyph="complete"]')).toBeVisible()
    await expect(page.getByRole('main').locator('[data-slot="badge"]')).toHaveCount(0)
    await expect(page.getByRole('main').getByRole('region', { name: 'Subagents' })).toHaveCount(0)
    expect((await header.boundingBox())?.height).toBe(54)

    const report = page.getByTestId('subtask-report')
    await expect(report).toHaveCSS('border-top-left-radius', '16px')
    expect((await report.boundingBox())?.width ?? 0).toBeLessThanOrEqual(721)
    await expect(page.getByText('Read-only. The parent agent directs this subagent')).toHaveCSS(
      'border-top-left-radius',
      '14px',
    )

    await header.getByRole('button', { name: FANOUT.dashboard.description }).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${id}/sub/${FANOUT.dashboard.id}$`))
    await expect(agentHeader(page).getByRole('heading', { name: FANOUT.dashboard.description })).toBeVisible()
    await agentHeader(page).getByRole('button', { name: title }).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
  })

  test("the parent's chat marks a failed subagent on its shape alone", async ({ page }) => {
    const { id } = await seedFanOut()
    await page.goto(`/#agents/${id}`)
    const failed = page.getByTestId('subtask-card').filter({ hasText: FANOUT.failed.description })
    await expect(failed.locator('[data-glyph="error"]')).toBeVisible()
    await expect(failed).not.toHaveCSS('border-top-color', await tokenColour(page, '--destructive'))
    await expect(failed).toHaveCSS('border-top-left-radius', '12px')
  })

  test('an archived agent keeps the agent header row with Restore and Delete', async ({ page, request }) => {
    const { id, title } = await seedFanOut()
    await openArchived(page, request, id)
    const header = agentHeader(page)
    await expect(header.getByRole('heading', { name: title })).toBeVisible()
    await expect(header).toContainText('Archived')
    await expect(header.getByRole('button', { name: 'Restore' })).toBeVisible()
    await expect(header.getByRole('button', { name: 'Delete agent' })).toBeVisible()
    expect((await header.boundingBox())?.height).toBe(54)
  })
})

test('with the Calm layout off a subagent keeps the classic header and strip', async ({ page }) => {
  const { id } = await seedFanOut()
  await page.goto(`/#agents/${id}/sub/${FANOUT.nested.id}`)
  await expect(page.getByRole('main').getByRole('region', { name: 'Subagents' })).toBeVisible()
  await expect(page.getByRole('main').locator('[data-slot="badge"]').filter({ hasText: 'done' })).toBeVisible()
  await expect(page.getByTestId('agent-header')).toHaveCount(0)
})
