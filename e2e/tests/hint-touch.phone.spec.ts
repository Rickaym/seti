import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { hintText, holdDown, openHint } from './support/hint.js'

test('a long press on an agent row shows its hint and opens nothing; a tap opens it', async ({ page }) => {
  const id = await seedIdleAgent('Hold to read')
  await page.goto('/#agents')
  const row = page.locator(`[data-task-id="${id}"]`).getByRole('button', { name: 'Hold to read' })
  await holdDown(page, row)
  expect((await hintText(page)).split('\n')).toEqual(expect.arrayContaining(['idle']))
  await expect(page).toHaveURL(/#agents$/)
  await page.evaluate(async () => {
    await new Promise((settle) => requestAnimationFrame(() => requestAnimationFrame(settle)))
  })
  await expect(openHint(page), 'the hint stays after the finger lifts').toHaveAttribute('data-state', /open/)

  await page.getByRole('heading', { name: 'Agents' }).first().tap()
  await expect(openHint(page)).toBeHidden()
  await row.tap()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
  await expect(openHint(page)).toBeHidden()
})
