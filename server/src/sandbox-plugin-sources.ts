import { folderIndex } from './path-within.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/** A local marketplace folder as the host has it, and where Claude Code's records name it. */
export interface PluginSource {
  src: string
  dest: string
}

type PluginLayout = Pick<SandboxLayout, 'pluginSources' | 'codex' | 'gemini' | 'maintenance'>

/**
 * The checked local marketplace folders the user's Claude Code plugins load from, read-only at
 * the paths Claude Code recorded and skipped when gone; none for another runtime, a bare session
 * or one a folder in `shown` already shows.
 */
export function pluginMounts(layout: PluginLayout, shown: readonly string[]): Mount[] {
  if (layout.codex === true || layout.gemini === true || layout.maintenance?.bare === true) {
    return []
  }
  const bound = folderIndex(shown)
  return (layout.pluginSources ?? [])
    .filter(({ dest }) => !bound.within(dest))
    .map(({ src, dest }): Mount => ({ kind: 'ro-bind', src, dest, optional: true }))
}
