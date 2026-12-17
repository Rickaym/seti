import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { folderIndex, withinFolder } from './path-within.js'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'

/** What decides which of the user's plugin folders a sandbox may show. */
export type PluginSourceRules = Pick<SandboxLayout, 'home' | 'setiHome' | 'claudeHome' | 'hidden' | 'agents'>

/** A local marketplace folder as the host has it, and where Claude Code's records name it. */
interface PluginSource {
  src: string
  dest: string
}

const settingsSchema = z.object({ enabledPlugins: z.record(z.string(), z.unknown()).optional() })

const marketplacesSchema = z.record(z.string(), z.unknown())

const marketplaceSchema = z.object({ installLocation: z.string() })

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
  } catch {
    return null
  }
}

const real = (file: string): string | null => {
  try {
    return fs.realpathSync(file)
  } catch {
    return null
  }
}

/** The marketplaces the user's own Claude Code settings turn at least one plugin on from. */
function enabledMarketplaces(claudeHome: string): Set<string> {
  const parsed = settingsSchema.safeParse(readJson(path.join(claudeHome, 'settings.json')))
  const entries = parsed.success ? Object.entries(parsed.data.enabledPlugins ?? {}) : []
  return new Set(
    entries
      .filter(([, on]) => on !== false && on !== null && on !== undefined)
      .flatMap(([id]) => {
        const at = id.lastIndexOf('@')
        return at > 0 && at < id.length - 1 ? [id.slice(at + 1)] : []
      }),
  )
}

/**
 * Whether a folder must stay out: the home or a folder above it, and anything in or holding
 * Seti's or Claude Code's home, the agents root or a hidden path. Each of those is checked as
 * given and resolved, so a link cannot lead around them.
 */
function refused(dir: string, rules: PluginSourceRules): boolean {
  const kept = [rules.setiHome, rules.claudeHome, rules.agents.root, ...rules.hidden]
  const both = (files: readonly string[]) => files.flatMap((file) => [file, real(file) ?? file])
  return (
    both([rules.home]).some((home) => withinFolder(home, dir)) ||
    both(kept).some((root) => withinFolder(dir, root) || withinFolder(root, dir))
  )
}

/** A marketplace's folder from Claude Code's record of it, resolved, or null when it stays out. */
function sourceOf(entry: unknown, rules: PluginSourceRules): PluginSource | null {
  const parsed = marketplaceSchema.safeParse(entry)
  if (!parsed.success || !path.isAbsolute(parsed.data.installLocation)) {
    return null
  }
  const dest = path.resolve(parsed.data.installLocation)
  const src = real(dest)
  if (src === null || fs.statSync(src, { throwIfNoEntry: false })?.isDirectory() !== true) {
    return null
  }
  return refused(dest, rules) || refused(src, rules) ? null : { src, dest }
}

/**
 * The local folders of the marketplaces the user's Claude Code settings turn a plugin on from,
 * which Claude Code reads those plugins from at the path it recorded. A marketplace Claude Code
 * keeps in its own plugins folder needs none, since that folder is mounted already.
 */
export function pluginSources(rules: PluginSourceRules): PluginSource[] {
  const wanted = enabledMarketplaces(rules.claudeHome)
  if (wanted.size === 0) {
    return []
  }
  const known = marketplacesSchema.safeParse(
    readJson(path.join(rules.claudeHome, 'plugins', 'known_marketplaces.json')),
  )
  if (!known.success) {
    return []
  }
  return Object.entries(known.data).flatMap(([name, entry]) => {
    const source = wanted.has(name) ? sourceOf(entry, rules) : null
    return source === null ? [] : [source]
  })
}

type PluginLayout = PluginSourceRules & Pick<SandboxLayout, 'codex' | 'gemini' | 'maintenance'>

/**
 * The local marketplace folders the user's Claude Code plugins load from, read-only at the paths
 * Claude Code recorded; none for another runtime, a bare session or one a folder in `shown`
 * already shows.
 */
export function pluginMounts(layout: PluginLayout, shown: readonly string[]): Mount[] {
  if (layout.codex === true || layout.gemini === true || layout.maintenance?.bare === true) {
    return []
  }
  const bound = folderIndex(shown)
  return pluginSources(layout)
    .filter(({ dest }) => !bound.within(dest))
    .map(({ src, dest }): Mount => ({ kind: 'ro-bind', src, dest }))
}
