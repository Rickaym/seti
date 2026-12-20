import { expect, test } from './support/fixtures.js'
import { agentWritableDefault } from './support/plugin-agents.js'

test.use({ allowedHttpStatuses: [400] })

test('a default an agent can write says agents do not load it, and a new one there is refused', async ({
  page,
  request,
}) => {
  const seeded = await agentWritableDefault(request)
  try {
    await page.goto('/#settings/plugins')
    const main = page.getByRole('main')
    const note = main.getByText(`Agents do not load it: its folder ${seeded.shown} is a folder an agent can write`)
    await expect(note).toBeVisible()
    await expect(note).not.toHaveClass(/text-destructive/)

    await main.getByRole('button', { name: 'Add local plugin' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add local plugin' })
    await dialog.getByLabel('Plugin folder').fill(seeded.sibling)
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(
      page.getByText(/Agents could not load it: ~\/agent-plugins-.* is a folder an agent can write/),
    ).toBeVisible()
    await expect(dialog).toBeVisible()
  } finally {
    await seeded.cleanup()
  }
})
