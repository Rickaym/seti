import { RECOGNITIONS } from '@seti/shared'
import { expect, test } from './support/fixtures.js'
import {
  managedBridgeTag,
  openMcpSettings,
  RECOGNISED_TIMEOUT_MS,
  recognisedServers,
  recognisedTag,
} from './support/mcp-recognised.js'

test('each MCP server says what Seti recognises it as, and what that brings', async ({ page, request }) => {
  test.setTimeout(RECOGNISED_TIMEOUT_MS)
  const [bridge, plain] = await recognisedServers(request)
  try {
    const main = await openMcpSettings(page)
    const generic = recognisedTag(main, plain.name)
    await expect(generic).toHaveText(RECOGNITIONS.generic.label)
    await expect(generic).not.toHaveClass(/destructive|warning/)
    await generic.hover()
    await expect(page.getByRole('tooltip')).toContainText(RECOGNITIONS.generic.brings)
    const whatsapp = await managedBridgeTag(page, bridge.name)
    await expect(whatsapp).toHaveText(RECOGNITIONS.whatsapp.label)
    await whatsapp.hover()
    await expect(page.getByRole('tooltip')).toContainText(RECOGNITIONS.whatsapp.brings)
  } finally {
    await Promise.all([bridge.remove(request), plain.remove(request)])
  }
})
