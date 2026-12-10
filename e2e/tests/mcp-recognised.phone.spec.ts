import { RECOGNITIONS } from '@seti/shared'
import { expect, test } from './support/fixtures.js'
import { openMcpSettings, RECOGNISED_TIMEOUT_MS, recognisedServers, recognisedTag } from './support/mcp-recognised.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone each MCP server says what Seti recognises it as, and the page fits', async ({ page, request }) => {
  test.setTimeout(RECOGNISED_TIMEOUT_MS)
  const [bridge, plain] = await recognisedServers(request)
  try {
    const main = await openMcpSettings(page)
    await expect(recognisedTag(main, bridge.name)).toHaveText(RECOGNITIONS.whatsapp.label)
    await expect(recognisedTag(main, plain.name)).toHaveText(RECOGNITIONS.generic.label)
    await expectFitsPhone(page, 'MCP servers with what Seti recognises each as')
  } finally {
    await Promise.all([bridge.remove(request), plain.remove(request)])
  }
})
