import { RECOGNITIONS } from '@seti/shared'
import { expect, test } from './support/fixtures.js'
import {
  managedBridgeTag,
  openMcpSettings,
  RECOGNISED_TIMEOUT_MS,
  recognisedServers,
  recognisedTag,
} from './support/mcp-recognised.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone each MCP server says what Seti recognises it as, and the page fits', async ({ page, request }) => {
  test.setTimeout(RECOGNISED_TIMEOUT_MS)
  const [bridge, plain] = await recognisedServers(request)
  try {
    const main = await openMcpSettings(page)
    await expect(recognisedTag(main, plain.name)).toHaveText(RECOGNITIONS.generic.label)
    await expectFitsPhone(page, 'Custom MCP servers')
    await expect(await managedBridgeTag(page, bridge.name)).toHaveText(RECOGNITIONS.whatsapp.label)
    await expectFitsPhone(page, 'Managed WhatsApp account details')
  } finally {
    await Promise.all([bridge.remove(request), plain.remove(request)])
  }
})
