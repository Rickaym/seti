import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { mcpRows, PROBE_TIMEOUT_MS, QUERY_KEY, seedQueryServers } from './support/query-servers.js'

test('a phone shows a server left out of the sandbox with its reason', async ({ page, request }) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const { id, keyed, remove } = await seedQueryServers(request)
  try {
    const region = await mcpRows(page, id)
    const row = region.getByRole('listitem').filter({ hasText: keyed })
    await expect(row.getByLabel('Not in the sandbox')).toBeVisible()
    await expect(row).toContainText('the query parameter api_key in its URL can carry a key')
    await expect(page.locator('body')).not.toContainText(QUERY_KEY)
    await expectFitsPhone(page, 'the access list with a server left out of the sandbox')
  } finally {
    await remove()
  }
})
