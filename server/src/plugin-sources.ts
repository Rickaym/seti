import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { checkFolder, type FolderWorld } from './agent-terminal-folders.js'
import { folderWorld } from './agent-terminal-shell.js'
import { CLAUDE_HOME } from './config.js'
import { withinFolder } from './path-within.js'
import type { PluginSource } from './sandbox-plugin-sources.js'

/** A local marketplace an enabled plugin comes from: its folder as recorded and resolved. */
export interface MarketplaceCheck extends PluginSource {
  name: string
  /** Why sandboxed agents are not shown the folder; null when they are. */
  problem: string | null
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
 * One marketplace's folder checked with the rules for folders shown to agents' terminals; null
 * for a record with no absolute folder, or one in Claude Code's plugins folder, mounted already.
 */
function checked(name: string, entry: unknown, world: FolderWorld, claudeHome: string): MarketplaceCheck | null {
  const parsed = marketplaceSchema.safeParse(entry)
  if (!parsed.success || !path.isAbsolute(parsed.data.installLocation)) {
    return null
  }
  if (withinFolder(path.resolve(parsed.data.installLocation), path.join(claudeHome, 'plugins'))) {
    return null
  }
  const check = checkFolder(parsed.data.installLocation, world)
  const folder = check.problem === null && fs.statSync(check.real, { throwIfNoEntry: false })?.isDirectory() === true
  const problem = check.problem ?? (folder ? null : 'is not a folder')
  return { name, dest: check.absolute, src: check.real, problem }
}

/**
 * The local marketplace folders the user's Claude Code settings turn a plugin on from, each
 * checked against what agents can write and what the sandbox keeps from them.
 */
export function marketplaceChecks(world: FolderWorld, claudeHome: string = CLAUDE_HOME): MarketplaceCheck[] {
  const wanted = enabledMarketplaces(claudeHome)
  if (wanted.size === 0) {
    return []
  }
  const known = marketplacesSchema.safeParse(readJson(path.join(claudeHome, 'plugins', 'known_marketplaces.json')))
  if (!known.success) {
    return []
  }
  return Object.entries(known.data).flatMap(([name, entry]) => {
    const check = wanted.has(name) ? checked(name, entry, world, claudeHome) : null
    return check === null ? [] : [check]
  })
}

/** The marketplace folders a Claude Code agent's sandbox shows now, for its launch plan. */
export async function pluginSources(): Promise<PluginSource[]> {
  return marketplaceChecks(await folderWorld())
    .filter((check) => check.problem === null)
    .map(({ src, dest }) => ({ src, dest }))
}

/** Why sandboxed agents do not load each marketplace's plugins, by marketplace, for Settings. */
export async function marketplaceProblems(): Promise<ReadonlyMap<string, string>> {
  const world = await folderWorld()
  const { home } = world.ctx
  const tilde = (file: string) => (withinFolder(file, home) ? `~${file.slice(home.length)}` : file)
  return new Map(
    marketplaceChecks(world).flatMap((check) =>
      check.problem === null
        ? []
        : [[check.name, `Agents do not load it: its marketplace folder ${tilde(check.dest)} ${check.problem}`]],
    ),
  )
}
