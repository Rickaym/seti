import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { expectFlat } from './support/flat-field.js'

const LONG = Array.from({ length: 40 }, (_, index) => `line ${String(index)}`).join('\n')

test('the message box has the only rounded edge: its field is flat in every state, dark and light', async ({
  page,
}) => {
  const id = await seedIdleAgent('Flat field agent')
  await page.goto(`/#agents/${id}`)
  const box = page.getByRole('main').getByTestId('message-box')
  const field = box.getByRole('combobox', { name: 'Reply' })
  await expect(field).toBeVisible()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expectFlat(field, `${scheme}, empty`)
    await field.click()
    await expectFlat(field, `${scheme}, focused`)
    await field.fill(LONG)
    await field.evaluate((node) => {
      node.scrollTo({ top: node.scrollHeight })
    })
    await expectFlat(field, `${scheme}, long and scrolled`)
    await field.fill('')
    await field.blur()
  }
  const radius = await box.evaluate((node) => getComputedStyle(node).borderTopLeftRadius)
  expect(parseFloat(radius)).toBeGreaterThan(0)
})

test("the start page's box keeps one rounded edge too", async ({ page }) => {
  await page.goto('/#home')
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: 'New agent' }).click()
  const start = page.getByRole('main').getByTestId('message-box')
  await expect(start).toBeVisible()
  await expectFlat(start.locator('textarea').first(), 'start page')
})
