import type { Locator, Page } from '@playwright/test'
import type { CapabilitiesSummary, Envelope, McpStatus } from '@seti/shared'
import { mockHost } from './resources.js'

/** Serves the MCP summary with these server counts, the rest of the summary as the server has it. */
export async function serveMcp(page: Page, servers: Partial<Record<McpStatus, number>>): Promise<void> {
  await page.route('**/api/capabilities/summary', async (route) => {
    const real = (await (await route.fetch()).json()) as Envelope<CapabilitiesSummary | null>
    const base: Record<McpStatus, number> = { connected: 0, 'needs-auth': 0, failed: 0, pending: 0, disabled: 0 }
    const data: CapabilitiesSummary = {
      cwd: real.data?.cwd ?? '/',
      probed_at: new Date().toISOString(),
      servers: { ...base, ...servers },
      tools: 40,
      skills: real.data?.skills ?? 0,
      subagents: real.data?.subagents ?? 0,
    }
    await route.fulfill({ json: { ...real, data } })
  })
}

/** A quiet host and twelve MCP servers connected of fifteen, three turned off: nothing to check. */
export async function quietHealth(page: Page): Promise<void> {
  await mockHost(page, { cpu: 12, memory: 30, rules: [] })
  await serveMcp(page, { connected: 12, disabled: 3 })
}

/** Whether no tool of the grid is an empty box: each draws something with a width. */
export const toolsWithoutGaps = async (tools: Locator): Promise<boolean> =>
  tools.evaluate((nav) => [...nav.children].every((child) => child.getBoundingClientRect().width > 0))

/** An element's text colour beside the one a theme class such as `text-destructive` gives. */
export async function colourOf(element: Locator, className: string): Promise<{ element: string; token: string }> {
  return element.evaluate((node, name) => {
    const probe = document.createElement('span')
    probe.className = name
    document.body.append(probe)
    const token = getComputedStyle(probe).color
    probe.remove()
    return { element: getComputedStyle(node).color, token }
  }, className)
}
