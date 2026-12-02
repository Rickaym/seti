import type { PermissionPolicy } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { GMAIL_PASTE, GMAIL_RULES, removeGmailRules } from './support/rule-paste.js'
import { tapOption } from './support/select.js'

test.afterEach(async ({ request }) => {
  await removeGmailRules(request)
})

test('the ten Gmail tools pasted on a phone wrap as chips and add with one tap', async ({ page, request }) => {
  await removeGmailRules(request)
  await page.goto('/#settings/permissions')
  const rules = page.getByRole('region', { name: 'Global rules' })
  await tapOption(rules.getByRole('combobox', { name: 'Rule action' }), 'allow')
  const field = rules.getByRole('textbox', { name: 'New rule' })
  await field.tap()
  await page.keyboard.insertText(GMAIL_PASTE)
  await expect(rules.getByRole('list', { name: 'Rules to add' }).getByRole('listitem')).toHaveCount(10)
  await expectFitsPhone(page, 'pasted rules')
  const add = rules.getByRole('button', { name: 'Add 10' })
  await field.scrollIntoViewIfNeeded()
  await expect(add).toBeInViewport()
  expect((await add.boundingBox())?.y ?? Infinity).toBeLessThan((await field.boundingBox())?.y ?? 0)
  await page.screenshot({ path: test.info().outputPath('rule-paste-phone.png'), fullPage: true })
  await add.tap()

  await expect(rules.getByRole('list', { name: 'Rules to add' })).toBeHidden()
  for (const rule of GMAIL_RULES) {
    await expect(rules.getByText(rule, { exact: true })).toBeVisible()
  }
  const policy = await apiData<PermissionPolicy>(request, '/permissions')
  expect(policy.rules.filter((rule) => GMAIL_RULES.includes(rule.rule))).toHaveLength(10)
})
