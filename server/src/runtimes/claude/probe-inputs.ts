import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { SdkPluginConfig } from '@anthropic-ai/claude-agent-sdk'
import { CLAUDE_HOME } from '../../config.js'

/** The most entries one skills or commands folder adds, so a huge folder costs a bounded stat. */
const MOST_ENTRIES = 500

const changedAt = (file: string) => {
  try {
    return String(fs.statSync(file).mtimeMs)
  } catch {
    return '-'
  }
}

/** Names and change times of a folder's first level; a skill counts by its SKILL.md. */
function entries(dir: string, skills: boolean): string[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir).toSorted((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
  return names.slice(0, MOST_ENTRIES).map((name) => {
    const full = path.join(dir, name)
    return `${full}\t${changedAt(skills ? path.join(full, 'SKILL.md') : full)}`
  })
}

/** Folders whose `skills` and `commands` Claude Code lists: the user's, the agent's, plugins'. */
const roots = (cwd: string, plugins: readonly string[], dirs: readonly string[], home: string) => [
  home,
  ...[cwd, ...dirs].map((dir) => path.join(dir, '.claude')),
  ...plugins,
]

/** Settings files that add commands or tool servers to the list. */
const settingsFiles = (cwd: string, home: string) => [
  path.join(home, 'settings.json'),
  path.join(cwd, '.mcp.json'),
  path.join(cwd, '.claude', 'settings.json'),
  path.join(cwd, '.claude', 'settings.local.json'),
]

/**
 * A fingerprint of what a probe's list depends on besides the session: the plugins and further
 * folders it loads, and the names and change times of the skills, commands and settings they and
 * the user's own folder hold. Stats only; no file is read.
 */
export function probeInputs(
  cwd: string,
  setup: { plugins: readonly SdkPluginConfig[]; dirs: readonly string[] },
  home: string = CLAUDE_HOME,
): string {
  const plugins = setup.plugins.map((plugin) => plugin.path).toSorted((a, b) => a.localeCompare(b))
  const lines = [...plugins, '', ...setup.dirs, '']
  for (const root of roots(cwd, plugins, setup.dirs, home)) {
    lines.push(...entries(path.join(root, 'skills'), true), ...entries(path.join(root, 'commands'), false))
  }
  lines.push(...settingsFiles(cwd, home).map((file) => `${file}\t${changedAt(file)}`))
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 32)
}
