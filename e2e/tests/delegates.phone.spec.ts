import { BRIEF_LINE, seedDelegates } from './support/delegates.js'
import { expect, test, unique } from './support/fixtures.js'
import { tapMoreAction } from './support/phone-agent.js'
import { expectFitsPhone } from './support/phone-layout.js'

test("a phone opens a helper from its lead's Subagents sheet with its brief closed", async ({ page }) => {
  const ids = await seedDelegates(
    unique('Lead payments refactor'),
    unique('Helper migration tests'),
    unique('Unrelated docs'),
  )
  await page.goto(`/#agents/${ids.lead}`)
  await tapMoreAction(page, 'Subagents')
  await page.getByTestId('subagents-sheet').getByTestId('subagent-row').tap()
  await expect(page.getByRole('combobox', { name: 'Reply' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`#agents/${ids.helper}$`))
  const transcript = page.getByRole('region', { name: 'Transcript' })
  await expect(transcript.getByText('Write the migration tests for the ledger change.')).toBeVisible()
  const fold = transcript.getByTestId('handover-brief')
  await expect(fold.locator('summary')).toHaveText(/Brief of Lead payments refactor/)
  await expect(transcript.getByText(BRIEF_LINE)).toBeHidden()
  await expectFitsPhone(page, 'a helper whose first message carries a closed brief')
  await page.screenshot({ path: test.info().outputPath('delegates-phone-brief-closed.png') })
  await fold.locator('summary').tap()
  await expect(transcript.getByText(BRIEF_LINE)).toBeVisible()
  await expectFitsPhone(page, 'an open brief')
  await page.screenshot({ path: test.info().outputPath('delegates-phone-brief-open.png') })
})
