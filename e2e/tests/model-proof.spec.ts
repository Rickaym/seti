import { CODEX_MODELS } from '@seti/shared'
import { expect, test } from './support/fixtures.js'
import { proofWord } from './support/model-proof.js'

test("each runtime card lists its models' proof, with a tooltip on the word", async ({ page }) => {
  await page.goto('/#settings/runtimes')
  const codex = page.getByRole('main').getByRole('region', { name: 'Codex' })
  for (const model of CODEX_MODELS) {
    await expect(codex.getByTestId(`proof-${model}`)).toContainText(proofWord('codex', model))
  }
  const line = codex.getByTestId('proof-gpt-5.5')
  await line.getByText(proofWord('codex', 'gpt-5.5')).hover()
  await expect(page.getByRole('tooltip')).toContainText(/Seti feature|Failed:/)
  const claude = page.getByRole('main').getByRole('region', { name: 'Claude Code' })
  await expect(claude.getByText('Proof', { exact: true })).toBeVisible()
  await expect(claude.locator('[data-testid^="proof-"]').first()).toBeVisible()
})
