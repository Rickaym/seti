import type { AuditedCalls, PermissionPolicy } from '@seti/shared'
import {
  agentThatDeploys,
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
import { PERMISSION_COMMAND, PERMISSION_DONE } from './support/fake-permission.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { pickOption } from './support/select.js'

test.use({ serverEnv: { ...FAKE_CLAUDE_ENV, ...fakeGhEnv() } })

test.afterEach(async ({ request }) => {
  await clearAudited(request)
})

test('the audit log opens the saved calls in one click, and Seen, All seen and Ask next time work', async ({
  page,
  request,
}) => {
  await seedAudited(request)
  await page.goto('/#settings/audit')
  const entry = page.getByRole('main').getByRole('button', { name: 'To review 3' })
  await expect(entry).toHaveAttribute('aria-pressed', 'false')
  await entry.click()
  await expect(page).toHaveURL(/#settings\/audit\/review$/)
  const list = reviewList(page)
  await expect(list.getByRole('heading').first()).toHaveText(/Today|Yesterday/)
  await expect(list.getByRole('listitem')).toHaveCount(3)
  const done = auditedRow(page, 'Merge acme/web#214')
  await expect(done).toContainText('Checkout retries')
  await expect(done).toContainText('Merged into develop')
  await expect(auditedRow(page, 'Merge acme/api#88')).toContainText('Failed, into release/2.4')
  await expect(done.getByRole('link', { name: 'Open acme/web#214 on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/acme/web/pull/214',
  )
  await shots(page, 'to-review-desktop', (file) => test.info().outputPath(file))

  await done.getByRole('button', { expanded: false }).click()
  await expect(done).toContainText('Retry the checkout call once')
  await expect(done).toContainText(`${MERGE_AUDIT} for every agent`)
  await expect(done.getByLabel('Call as sent')).toContainText('gh pr merge 214 -R acme/web --squash')
  await shots(page, 'to-review-details-desktop', (file) => test.info().outputPath(file))

  await done.getByRole('button', { name: 'Ask next time' }).click()
  await expect(done).toContainText('(now ask)')
  await expect(done.getByRole('button', { name: 'Ask next time' })).toHaveCount(0)
  const { rules } = await apiData<PermissionPolicy>(request, '/permissions')
  expect(rules.find((rule) => rule.rule === MERGE_AUDIT)?.behavior).toBe('ask')

  await done.getByRole('button', { name: 'Seen', exact: true }).click()
  await expect(done).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('button', { name: 'To review 2' })).toBeVisible()
  await list.getByRole('button', { name: 'All seen' }).click()
  await expect(list.getByRole('listitem')).toHaveCount(0)
  await expect(list).toContainText('Nothing to look over.')
  await list.getByRole('button', { name: 'Show seen' }).click()
  await expect(list.getByRole('listitem')).toHaveCount(3)
})

test('an Audit rule added in Settings runs the call without asking and saves it with its place in the chat', async ({
  page,
  request,
}) => {
  await page.goto('/#settings/permissions')
  const editor = page.getByRole('region', { name: 'Global rules' })
  await pickOption(editor.getByRole('combobox', { name: 'Rule action' }), 'Audit')
  const field = editor.getByRole('textbox', { name: 'New rule' })
  await expect(field).toHaveAttribute('placeholder', MERGE_AUDIT)
  await field.fill(`Bash(${PERMISSION_COMMAND})`)
  await editor.scrollIntoViewIfNeeded()
  await shots(page, 'rule-editor-desktop', (file) => test.info().outputPath(file))
  await editor.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(editor.getByRole('list', { name: 'Audit rules' })).toContainText(PERMISSION_COMMAND)

  const id = await agentThatDeploys(request, 'Audited deploy')
  await expect
    .poll(async () => (await apiData<AuditedCalls>(request, '/permissions/audited')).calls.map((call) => call.state))
    .toEqual(['done'])

  await page.goto('/#settings/audit/review')
  const row = auditedRow(page, PERMISSION_COMMAND)
  await expect(row).toContainText('Done')
  await row.getByRole('button', { expanded: false }).click()
  await row.getByRole('button', { name: 'Open chat' }).click()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}`))
  await expect(page.getByRole('main').getByText(PERMISSION_DONE, { exact: true })).toBeVisible()
  await expect(page.getByTestId('chat-find-count')).toHaveText('1 of 1')
  await expect(page.getByRole('main').getByRole('region', { name: 'Permission request for Bash' })).toHaveCount(0)
})

test('the rule editor warns while a merge rule names a branch no repository has, and once it is added', async ({
  page,
}) => {
  setFakeBranches({ 'acme/web': ['main'] })
  await page.goto('/#settings/permissions')
  const editor = page.getByRole('region', { name: 'Global rules' })
  await pickOption(editor.getByRole('combobox', { name: 'Rule action' }), 'Ask')
  const field = editor.getByRole('textbox', { name: 'New rule' })
  const warning = editor.getByRole('status').filter({ hasText: 'No repository' })
  await field.fill(WRONG_BRANCH)
  await expect(warning).toHaveText(WRONG_BRANCH_WARNING)
  await shots(page, 'rule-branch-desktop', (file) => test.info().outputPath(file))
  await field.fill(WRONG_BRANCH.replace('production', 'main'))
  await expect(warning).toHaveCount(0)
  await field.fill(WRONG_BRANCH)
  await editor.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(editor.getByRole('list', { name: 'Ask rules' })).toContainText(WRONG_BRANCH)
  await expect(field).toHaveValue('')
  await expect(warning).toHaveText(WRONG_BRANCH_WARNING)
})
