import type { SdkPluginConfig } from '@anthropic-ai/claude-agent-sdk'
import type { CapabilitiesSnapshot } from '@seti/shared'
import { probeInputs } from './probe-inputs.js'

/** What a directory's probe loads besides the directory, and the fingerprint of what it lists. */
export interface ProbeSetup {
  plugins: readonly SdkPluginConfig[]
  dirs: string[]
  inputs?: string
}

/** Stats are reused this long for the same plugins and folders, so reopening a menu is free. */
const REUSE_MS = 3000
const recent = new Map<string, { set: string; at: number; inputs: string }>()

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

export const pluginPaths = (plugins: readonly SdkPluginConfig[]) =>
  plugins.map((plugin) => plugin.path).toSorted((a, b) => a.localeCompare(b))

async function setupOf(cwd: string, reuse: boolean): Promise<ProbeSetup> {
  const setup = { plugins: await provider(cwd), dirs: await probeDirs(cwd) }
  const set = [...pluginPaths(setup.plugins), '', ...setup.dirs].join('\n')
  const known = recent.get(cwd)
  if (reuse && known?.set === set && Date.now() - known.at < REUSE_MS) {
    return { ...setup, inputs: known.inputs }
  }
  const inputs = probeInputs(cwd, setup)
  recent.set(cwd, { set, at: Date.now(), inputs })
  return { ...setup, inputs }
}

/** The plugins and further folders a directory's probe loads, with the fingerprint taken now. */
export const probeSetup = async (cwd: string) => setupOf(cwd, false)

/** Whether a snapshot lists what its directory would list now: same plugins, folders and files. */
export const sameInputs = async (snapshot: CapabilitiesSnapshot) =>
  snapshot.inputs === (await setupOf(snapshot.cwd, true)).inputs
