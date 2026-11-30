import type { SdkPluginConfig } from '@anthropic-ai/claude-agent-sdk'
import type { CapabilitiesSnapshot } from '@seti/shared'

/** What a directory's probe loads besides the directory: plugins and further folders. */
export interface ProbeSetup {
  plugins: readonly SdkPluginConfig[]
  dirs: string[]
}

type ProbePlugins = (cwd: string) => Promise<SdkPluginConfig[]>
type ProbeDirs = (cwd: string) => Promise<string[]>

let provider: ProbePlugins = async (_cwd: string) => Promise.resolve([])
let dirsProvider: ProbeDirs = async (_cwd: string) => Promise.resolve([])

/** Sets the local plugins a directory's probe loads: its agent's, else what a new task gets. */
export function setProbePlugins(next: ProbePlugins): void {
  provider = next
}

/** Sets the further folders a directory's probe offers Claude Code: those of its agent. */
export function setProbeDirs(next: ProbeDirs): void {
  dirsProvider = next
}

/** The further folders of a directory's probe, sorted. */
const probeDirs = async (cwd: string) => (await dirsProvider(cwd)).toSorted((a, b) => a.localeCompare(b))

/** The plugins and further folders a directory's probe loads. */
export const probeSetup = async (cwd: string): Promise<ProbeSetup> => ({
  plugins: await provider(cwd),
  dirs: await probeDirs(cwd),
})

export const pluginPaths = (plugins: readonly SdkPluginConfig[]) =>
  plugins.map((plugin) => plugin.path).toSorted((a, b) => a.localeCompare(b))

/** Whether a snapshot was probed with the plugins and further folders its directory loads now. */
export async function loadsSamePlugins(snapshot: CapabilitiesSnapshot): Promise<boolean> {
  const now = pluginPaths(await provider(snapshot.cwd))
  const dirs = await probeDirs(snapshot.cwd)
  return snapshot.plugins?.join('\n') === now.join('\n') && (snapshot.dirs ?? []).join('\n') === dirs.join('\n')
}
