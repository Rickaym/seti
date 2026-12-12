import { pickMore } from './support/calm-header.js'
import { BRIEF_LINE, seedDelegates } from './support/delegates.js'
import { expect, test, unique } from './support/fixtures.js'
import { agentList } from './support/frame.js'

test("an agent started by another opens from its caller's subagents list with its brief", async ({ page }) => {
  const lead = unique('Lead payments refactor')
  const ids = await seedDelegates(lead, unique('Helper migration tests'), unique('Unrelated docs'))
  await page.goto(`/#agents/${ids.lead}`)
  const list = agentList(page)
  await expect(list.locator(`[data-task-id="${ids.other}"]`)).toBeVisible()
  await expect(list.locator(`[data-task-id="${ids.helper}"]`)).toHaveCount(0)
  await pickMore(page, /^Subagents/)
  await page.getByRole('dialog', { name: 'Subagents' }).getByTestId('subagent-row').click()
  await expect(page).toHaveURL(new RegExp(`#agents/${ids.helper}$`))
  const fold = page.getByRole('region', { name: 'Transcript' }).getByTestId('handover-brief')
  await expect(fold.locator('summary')).toHaveText(new RegExp(`Brief of ${lead}`))
  await fold.locator('summary').click()
  await expect(fold.getByText(BRIEF_LINE)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('delegates-desktop-brief.png') })
})
