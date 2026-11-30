import type { SdkPluginConfig } from '@anthropic-ai/claude-agent-sdk'
import type { CapabilitiesSnapshot } from '@seti/shared'

type ProbePlugins = (cwd: string) => Promise<SdkPluginConfig[]>

let provider: ProbePlugins = async (_cwd: string) => Promise.resolve([])

/** Sets the local plugins a directory's probe loads: its agent's, else what a new task gets. */
export function setProbePlugins(next: ProbePlugins): void {
  provider = next
}

export const probePlugins = async (cwd: string) => provider(cwd)

export const pluginPaths = (plugins: readonly SdkPluginConfig[]) =>
  plugins.map((plugin) => plugin.path).toSorted((a, b) => a.localeCompare(b))

/** Whether a snapshot was probed with the plugins its directory loads now. */
export async function loadsSamePlugins(snapshot: CapabilitiesSnapshot): Promise<boolean> {
  const now = pluginPaths(await provider(snapshot.cwd))
  return snapshot.plugins?.join('\n') === now.join('\n')
}
