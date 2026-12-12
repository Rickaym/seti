import { codexOff, codexReady } from './support/codex.js'
import { expect, test } from './support/fixtures.js'
import { newAgentButton } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { closeList, groupNames, listOf, tapOption } from './support/select.js'

test('a phone picks a Codex model for a new agent with touch-sized selects', async ({ page, request }) => {
  await codexOff(request)
  try {
    await page.goto('/#agents')
    const main = page.getByRole('main')
    await newAgentButton(page).tap()
    await expect(main.getByLabel('Message')).toBeVisible()
    await expect(main.getByRole('combobox', { name: 'Model' })).toHaveText('Default model')
    await main.getByRole('combobox', { name: 'Model' }).tap()
    await expect(listOf(page)).toBeVisible()
    expect(await groupNames(listOf(page))).toEqual(['Claude Code'])
    await closeList(page)

    await codexReady(request)
    await page.reload()
    const model = main.getByRole('combobox', { name: 'Model' })
    await expect(model).toHaveText('Default model')
    await expectTouchTarget(model, 'model select')
    await expectFitsPhone(page, 'start page with the model selector')

    await tapOption(model, 'gpt-5.5')
    await expect(model).toHaveText('gpt-5.5')
    const effort = main.getByRole('combobox', { name: 'Effort' })
    await expectTouchTarget(effort, 'effort select')
    await expect(main.getByRole('button', { name: 'Sandbox', exact: true })).toHaveCount(0)
    await expectFitsPhone(page, 'start page with a Codex model picked')
  } finally {
    await codexOff(request)
  }
})
