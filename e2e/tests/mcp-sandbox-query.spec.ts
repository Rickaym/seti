import { expect, test } from './support/fixtures.js'
import { mcpRows, PROBE_TIMEOUT_MS, QUERY_KEY, seedQueryServers } from './support/query-servers.js'

test("a sandboxed agent's access says which server stays out of its sandbox and why", async ({ page, request }) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const { id, plain, keyed, remove } = await seedQueryServers(request)
  try {
    const region = await mcpRows(page, id)
    const keyedRow = region.getByRole('listitem').filter({ hasText: keyed })
    await expect(keyedRow.getByLabel('Not in the sandbox')).toBeVisible()
    await expect(keyedRow).toContainText('the query parameter api_key in its URL can carry a key')
    const plainRow = region.getByRole('listitem').filter({ hasText: plain })
    await expect(plainRow.getByLabel('Not in the sandbox')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(QUERY_KEY)
  } finally {
    await remove()
  }
})
