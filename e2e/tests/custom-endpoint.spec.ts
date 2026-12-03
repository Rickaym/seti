import { addEndpoint, catchStart, codexWithoutKey, dropEndpoints, ENDPOINT, ENDPOINT_KEY } from './support/endpoints.js'
import { expect, test } from './support/fixtures.js'
import { openList } from './support/select.js'

test.use({ allowedHttpStatuses: [409], failureToasts: true })

const START_HINT = 'Your own endpoint: not proven by Seti.'

test('the user adds a custom endpoint, picks its model after the proven ones, and removes it', async ({
  page,
  request,
}) => {
  await codexWithoutKey(request)
  try {
    await page.goto('/#settings/runtimes')
    const card = page.getByRole('main').getByRole('region', { name: 'Custom endpoints' })
    await expect(card).toContainText('None yet.')
    await card.getByRole('button', { name: 'Add' }).click()
    const dialog = page.getByRole('dialog', { name: 'Custom endpoint' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill(ENDPOINT.name)
    await dialog.getByRole('textbox', { name: 'Base URL' }).fill(ENDPOINT.base_url)
    await dialog.getByRole('textbox', { name: 'Model' }).fill(ENDPOINT.model)
    await dialog.getByLabel('Key').fill(ENDPOINT_KEY)
    await dialog.getByRole('textbox', { name: 'Context (k tokens)' }).fill(ENDPOINT.context)
    await dialog.getByRole('button', { name: 'Add' }).click()
    await expect(dialog).toBeHidden()
    const row = card.getByTestId('custom-endpoint')
    await expect(row).toContainText('gemma-31b, llm.onprem.example, 64k context, no images')
    await expect(page.locator('body')).not.toContainText(ENDPOINT_KEY)

    await page.goto('/#agents/new')
    const main = page.getByRole('main')
    const model = main.getByRole('combobox', { name: 'Model' })
    const list = await openList(model)
    const codex = list.getByRole('group', { name: 'Codex' })
    await expect(codex.getByRole('option')).toHaveText(['onpremCustom'])
    await codex.getByRole('option', { name: /^onprem/ }).click()
    await expect(main.getByText(START_HINT)).toBeVisible()
    await expect(main.getByRole('combobox', { name: 'Effort' })).toHaveCount(0)
    const sent = await catchStart(page)
    await main.getByLabel('Message').fill('Summarise the notes')
    await main.getByRole('button', { name: 'Start agent' }).click()
    await expect.poll(sent).toMatchObject({ runtime: 'codex', model: 'custom:onprem' })

    await page.goto('/#settings/runtimes')
    await card.getByRole('button', { name: 'Remove onprem' }).click()
    await page.getByRole('dialog', { name: 'Confirm' }).getByRole('button', { name: 'Remove' }).click()
    await expect(card).toContainText('None yet.')
  } finally {
    await dropEndpoints(request)
  }
})

test('the endpoint form refuses a plain http base URL with the reason', async ({ page, request }) => {
  await codexWithoutKey(request)
  try {
    await page.goto('/#settings/runtimes')
    const card = page.getByRole('main').getByRole('region', { name: 'Custom endpoints' })
    await card.getByRole('button', { name: 'Add' }).click()
    const dialog = page.getByRole('dialog', { name: 'Custom endpoint' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill('lan')
    await dialog.getByRole('textbox', { name: 'Base URL' }).fill('http://llm.onprem.example:8000/v1')
    await dialog.getByRole('textbox', { name: 'Model' }).fill(ENDPOINT.model)
    await dialog.getByLabel('Key').fill(ENDPOINT_KEY)
    await dialog.getByRole('button', { name: 'Add' }).click()
    await expect(page.getByText("Use https on its default port; Seti's proxy adds the key only there")).toBeVisible()
    await expect(dialog).toBeVisible()
  } finally {
    await dropEndpoints(request)
  }
})

test('the user edits a custom endpoint without giving its key again', async ({ page, request }) => {
  await codexWithoutKey(request)
  try {
    await addEndpoint(request)
    await page.goto('/#settings/runtimes')
    const card = page.getByRole('main').getByRole('region', { name: 'Custom endpoints' })
    await card.getByRole('button', { name: 'Edit onprem' }).click()
    const dialog = page.getByRole('dialog', { name: 'Custom endpoint' })
    await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue(ENDPOINT.name)
    await expect(dialog.getByRole('textbox', { name: 'Base URL' })).toHaveValue(ENDPOINT.base_url)
    await expect(dialog.getByRole('textbox', { name: 'Context (k tokens)' })).toHaveValue(ENDPOINT.context)
    const key = dialog.getByLabel('Key')
    await expect(key).toHaveValue('')
    await expect(key).toHaveAttribute('placeholder', 'Leave empty to keep the current key')
    await dialog.getByRole('textbox', { name: 'Base URL' }).fill('https://gpu.onprem.example/v2')
    await dialog.getByRole('textbox', { name: 'Model' }).fill('gemma-41b')
    await dialog.getByRole('button', { name: 'Images' }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect(card.getByTestId('custom-endpoint')).toContainText(
      'gemma-41b, gpu.onprem.example, 64k context, images',
    )
    await expect(page.locator('body')).not.toContainText(ENDPOINT_KEY)
  } finally {
    await dropEndpoints(request)
  }
})
