import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { hintText } from './support/hint.js'

test('an agent row shows its hint on hover and still opens on a click', async ({ page }) => {
  const id = await seedIdleAgent('Hover to read')
  await page.goto('/#agents')
  const row = page.locator(`[data-task-id="${id}"]`).getByRole('button', { name: 'Hover to read' }).first()
  await row.hover()
  expect((await hintText(page)).split('\n')).toEqual(expect.arrayContaining(['idle']))
  await row.click()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
})
