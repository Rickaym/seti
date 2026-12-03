import { catchStart, codexWithoutKey, dropEndpoints, ENDPOINT, ENDPOINT_KEY } from './support/endpoints.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ allowedHttpStatuses: [409], failureToasts: true })

test('a phone adds a custom endpoint and starts an agent on it', async ({ page, request }) => {
  await codexWithoutKey(request)
  try {
    await page.goto('/#settings/runtimes')
    const card = page.getByRole('main').getByRole('region', { name: 'Custom endpoints' })
    const add = card.getByRole('button', { name: 'Add' })
    await expectTouchTarget(add)
    await add.tap()
    const dialog = page.getByRole('dialog', { name: 'Custom endpoint' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill(ENDPOINT.name)
    await dialog.getByRole('textbox', { name: 'Base URL' }).fill(ENDPOINT.base_url)
    await dialog.getByRole('textbox', { name: 'Model' }).fill(ENDPOINT.model)
    await dialog.getByLabel('Key').fill(ENDPOINT_KEY)
    await expectFitsPhone(page, 'the custom endpoint form')
    await dialog.getByRole('button', { name: 'Add' }).tap()
    await expect(dialog).toBeHidden()
    const row = card.getByTestId('custom-endpoint')
    await expect(row).toContainText('gemma-31b, llm.onprem.example, 32k context, no images')
    await expectTouchTarget(card.getByRole('button', { name: 'Remove onprem' }))
    await expectFitsPhone(page, 'Runtimes with a custom endpoint')
    await expect(page.locator('body')).not.toContainText(ENDPOINT_KEY)

    await page.goto('/#agents/new')
    const main = page.getByRole('main')
    const model = main.getByRole('combobox', { name: 'Model' })
    await model.tap()
    const option = page.getByRole('listbox').getByRole('option', { name: /^onprem/ })
    await expectTouchTarget(option, 'onprem option')
    await option.tap()
    await expect(main.getByText('Not proven by Seti; MCP servers start off.')).toBeVisible()
    await expectFitsPhone(page, 'the start page on a custom endpoint')
    const sent = await catchStart(page)
    await main.getByLabel('Message').fill('Summarise the notes')
    await main.getByRole('button', { name: 'Start agent' }).tap()
    await expect.poll(sent).toMatchObject({ runtime: 'codex', model: 'custom:onprem' })
  } finally {
    await dropEndpoints(request)
  }
})
