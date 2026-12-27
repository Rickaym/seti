import {
  auditedRow,
  clearAudited,
  MERGE_AUDIT,
  reviewList,
  seedAudited,
  shots,
  WRONG_BRANCH,
  WRONG_BRANCH_WARNING,
} from './support/audited-calls.js'
import { fakeGhEnv, setFakeBranches } from './support/fake-gh-env.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { tapOption } from './support/select.js'

test.use({ serverEnv: fakeGhEnv() })

test.afterEach(async ({ request }) => {
  await clearAudited(request)
})

test('on a phone the saved calls read in full rows, open by a tap and clear by a tap', async ({ page, request }) => {
  await seedAudited(request)
  await page.goto('/#settings/audit')
  const entry = page.getByRole('main').getByRole('button', { name: 'To review 3' })
  await expectTouchTarget(entry, 'To review')
  await entry.tap()
  const list = reviewList(page)
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expectFitsPhone(page, 'the calls to review')
  await shots(page, 'to-review-phone', (file) => test.info().outputPath(file))

  const row = auditedRow(page, 'Merge acme/web#214')
  const toggle = row.getByRole('button', { expanded: false })
  await expectTouchTarget(toggle, 'the row')
  await toggle.tap()
  for (const name of ['Seen', 'Ask next time', 'Open chat']) {
    await expectTouchTarget(row.getByRole('button', { name, exact: true }), name)
  }
  await expectFitsPhone(page, "a saved call's details")
  await shots(page, 'to-review-details-phone', (file) => test.info().outputPath(file))

  await row.getByRole('button', { name: 'Mark seen: Merge acme/web#214' }).tap()
  await expect(row).toHaveCount(0)
  await expect(list.getByRole('listitem')).toHaveCount(2)
})

test('on a phone an Audit rule is added in Settings', async ({ page }) => {
  await page.goto('/#settings/permissions')
  const editor = page.getByRole('region', { name: 'Global rules' })
  await tapOption(editor.getByRole('combobox', { name: 'Rule action' }), 'Audit')
  await editor.getByRole('textbox', { name: 'New rule' }).fill(MERGE_AUDIT)
  await expectFitsPhone(page, 'the audit rule form')
  await shots(page, 'rule-editor-phone', (file) => test.info().outputPath(file))
  await editor.getByRole('button', { name: 'Add', exact: true }).tap()
  await expect(editor.getByRole('list', { name: 'Audit rules' })).toContainText(MERGE_AUDIT)
})

test('on a phone the rule editor warns of a branch no repository has', async ({ page }) => {
  setFakeBranches({ 'acme/web': ['main'] })
  await page.goto('/#settings/permissions')
  const editor = page.getByRole('region', { name: 'Global rules' })
  await tapOption(editor.getByRole('combobox', { name: 'Rule action' }), 'Ask')
  await editor.getByRole('textbox', { name: 'New rule' }).fill(WRONG_BRANCH)
  await expect(editor.getByText(WRONG_BRANCH_WARNING)).toBeVisible()
  await expectFitsPhone(page, 'the branch warning')
  await shots(page, 'rule-branch-phone', (file) => test.info().outputPath(file))
})
