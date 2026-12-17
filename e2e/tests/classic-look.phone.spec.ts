import { fontOf } from './support/calm-layout.js'
import { classicSwitch, lookMarks, seedClassicAgent, switchClassic } from './support/classic-look.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget } from './support/phone-layout.js'
import { resetThemes } from './support/themes.js'

test.afterEach(async ({ request }) => {
  await resetThemes(request)
})

test('the phone turns the Classic look on and off, and every screen still fits', async ({ page }) => {
  const id = await seedClassicAgent(unique('Classic phone'))
  await page.goto(`/#agents/${id}`)
  const calm = await lookMarks(page, id)

  await switchClassic(page, true)
  await expectSwitchTarget(classicSwitch(page))
  await expectFitsPhone(page, 'Settings, General with the Classic look')

  await page.goto('/#agents')
  const row = page.getByRole('main').locator(`[data-task-id="${id}"] [data-agent-row]`)
  await expect(row).toBeVisible()
  await expect(row).toHaveCSS('border-radius', '0px')
  await expect(row).toHaveCSS('border-bottom-width', '1px')
  expect(await row.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('inset')
  expect(await fontOf(row)).toContain('JetBrains Mono')
  await expectFitsPhone(page, 'the agent list with the Classic look')

  await page.goto(`/#agents/${id}`)
  const bubble = page.getByRole('main').locator('[data-own-bubble]').first()
  await bubble.scrollIntoViewIfNeeded()
  await expect(bubble).toHaveCSS('margin-left', '0px')
  await expect(bubble).toHaveCSS('border-radius', '0px')
  await expect(page.getByRole('main').getByTestId('message-box')).toHaveCSS('border-radius', '0px')
  await expectFitsPhone(page, 'the conversation with the Classic look')

  await switchClassic(page, false)
  await page.goto(`/#agents/${id}`)
  expect(await lookMarks(page, id)).toEqual(calm)
})
