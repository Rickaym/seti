import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { listOf, tapOption } from './support/select.js'
import { surfaceOf, tokenColour } from './support/theme-tokens.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a phone opens the model list in the dark theme at touch size, not the system picker', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/#agents/new')
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  const model = page.getByRole('main').getByRole('combobox', { name: 'Model' })
  await expectTouchTarget(model, 'model picker')

  await model.tap()
  const list = listOf(page)
  await expect(list).toBeVisible()
  expect(await surfaceOf(list)).toEqual({
    background: await tokenColour(page, '--popover'),
    text: await tokenColour(page, '--popover-foreground'),
  })
  await expectFitsPhone(page, 'the open model list')
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()

  await tapOption(model, 'Opus')
  await expect(model).toHaveText('Opus')
})
