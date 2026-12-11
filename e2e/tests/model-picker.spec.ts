import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { listOf } from './support/select.js'
import { surfaceOf, tokenColour } from './support/theme-tokens.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the model list takes the dark theme and picks from the keyboard with type-ahead', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/#agents/new')
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  const model = page.getByRole('main').getByRole('combobox', { name: 'Model' })
  await expect(model).toHaveText('Default model')

  await model.focus()
  await page.keyboard.press('Enter')
  const list = listOf(page)
  await expect(list).toBeVisible()
  await expect(list.getByRole('group', { name: 'Claude Code' })).toBeVisible()
  await expect(list.getByRole('option', { name: 'Default model' })).toHaveAttribute('aria-selected', 'true')
  expect(await surfaceOf(list)).toEqual({
    background: await tokenColour(page, '--popover'),
    text: await tokenColour(page, '--popover-foreground'),
  })

  await page.keyboard.type('son')
  await expect(list.getByRole('option', { name: 'Sonnet' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(list.getByRole('option', { name: 'Haiku' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list).toBeHidden()
  await expect(model).toHaveText('Haiku')
  await expect(model).toBeFocused()
})
