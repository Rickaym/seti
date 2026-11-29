import { MCP_HOST_WARNING, type McpSelectionEntry } from '@seti/shared'
import { apiData, expect, test, toasts } from './support/fixtures.js'
import { addHostServer } from './support/host-mcp.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

const PROBE_TIMEOUT_MS = 60_000
const PROBING = /Starting Claude Code and waiting for MCP servers/

test('a phone turns on Host for a stdio server after reading what it trusts', async ({ page, request }) => {
  test.setTimeout(PROBE_TIMEOUT_MS * 3)
  const server = addHostServer()
  try {
    await expect
      .poll(
        async () => {
          server.ensure()
          await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
          const selection = await apiData<McpSelectionEntry[]>(request, '/mcp/selection')
          return selection.find((entry) => entry.name === server.name)?.host
        },
        { timeout: PROBE_TIMEOUT_MS * 2 },
      )
      .toBe('off')
    await page.goto('/#settings/mcp')
    const main = page.getByRole('main')
    await expect(main.getByText(PROBING)).toBeHidden({ timeout: PROBE_TIMEOUT_MS })
    const host = main.getByRole('switch', { name: `${server.name} runs on the host` })
    await expect(host).not.toBeChecked()
    await expectFitsPhone(page, 'MCP servers with Host')
    await host.click()
    const dialog = page.getByRole('dialog', { name: 'Run on the host' })
    await expect(dialog).toContainText(MCP_HOST_WARNING)
    const confirm = dialog.getByRole('button', { name: 'Run here' })
    await expectTouchTarget(confirm)
    await expectFitsPhone(page, 'Run on the host dialog')
    await confirm.click()
    await expect(toasts(page).filter({ hasText: `${server.name} runs on the host` })).toBeVisible()
    await expect(host).toBeChecked()
    const selection = await apiData<McpSelectionEntry[]>(request, '/mcp/selection')
    expect(selection.find((entry) => entry.name === server.name)?.host).toBe('on')
  } finally {
    await server.remove(request)
  }
})
