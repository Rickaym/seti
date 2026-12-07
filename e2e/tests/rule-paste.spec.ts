import type { PermissionPolicy } from '@seti/shared'
import { apiData, armed, expect, test } from './support/fixtures.js'
import { GMAIL_PASTE, GMAIL_RULES, removeGmailRules } from './support/rule-paste.js'
import { pickOption } from './support/select.js'

test.afterEach(async ({ request }) => {
  await removeGmailRules(request)
})

test('a pasted list of ten Gmail tools becomes ten allow rules', async ({ page, request }) => {
  await removeGmailRules(request)
  const asked = await request.post('/api/permissions/rules', { data: { behavior: 'ask', rule: 'mcp__gmail__reply' } })
  expect(asked.ok(), 'POST /api/permissions/rules').toBe(true)
  await page.goto('/#settings/permissions')
  const rules = page.getByRole('region', { name: 'Global rules' })
  await pickOption(rules.getByRole('combobox', { name: 'Rule action' }), 'Allow')
  const field = rules.getByRole('textbox', { name: 'New rule' })
  await field.fill(`${GMAIL_PASTE} Bash(git push`)
  await expect(rules.getByRole('alert')).toContainText('A "(" is never closed in Bash(git push')
  await expect(rules.getByRole('button', { name: /^Add/ })).toBeDisabled()

  await field.fill(`${GMAIL_PASTE} not-a-rule!`)
  const preview = rules.getByRole('list', { name: 'Rules to add' })
  await expect(preview.getByRole('listitem')).toHaveCount(11)
  await expect(preview.getByRole('listitem').filter({ hasText: 'mcp__gmail__reply' })).toContainText(
    'changes from Ask to Allow',
  )
  await expect(rules.getByRole('button', { name: 'Add 10' })).toBeDisabled()
  await preview.getByRole('button', { name: 'Drop not-a-rule!' }).click()
  await expect(rules.getByText('10 rules', { exact: true })).toBeVisible()
  await expect(rules.getByRole('button', { name: 'Add 10' })).toBeEnabled()
  await page.screenshot({ path: test.info().outputPath('rule-paste.png') })
  await field.press('Enter')

  const allowed = rules.getByRole('group', { name: 'Rules' }).getByRole('region', { name: 'Allow' })
  for (const rule of GMAIL_RULES) {
    await expect(allowed.getByText(rule, { exact: true })).toBeVisible()
  }
  await expect(field).toHaveValue('')
  await expect(preview.getByText(/^(sends|deletes)$/)).toHaveCount(0)
  const gmail = async () =>
    (await apiData<PermissionPolicy>(request, '/permissions')).rules
      .filter((rule) => GMAIL_RULES.includes(rule.rule))
      .map((rule) => `${rule.behavior} ${rule.rule}`)
  expect(await gmail()).toEqual(GMAIL_RULES.map((rule) => `allow ${rule}`))

  await (await armed(page.getByRole('button', { name: 'Undo', exact: true }))).click()
  await expect.poll(gmail).toEqual(['ask mcp__gmail__reply'])
  await expect(allowed).toBeHidden()

  await request.post('/api/permissions/rules/batch', { data: { behavior: 'allow', rules: GMAIL_RULES } })
  await page.reload()
  await field.fill(GMAIL_PASTE)
  await expect(preview.getByRole('listitem').first()).toContainText('already there')
  await expect(rules.getByRole('button', { name: 'Add', exact: true })).toBeDisabled()
})
