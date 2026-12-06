import type { GitHubKind } from '@seti/shared'
import { commandShape } from './shell-forms.js'
import { splitShell } from './shell-split.js'

/** A GitHub write a `gh` command makes that the push check does not name, for the proxy's grant. */
export interface CliWrite {
  kind: GitHubKind | '*'
  repo: string | null
}

/** The repository `-R` or `--repo` names, lowercased; null for the folder's. */
function repoFlag(words: readonly string[]): string | null {
  const at = words.findIndex((word) => word === '-R' || word === '--repo')
  const given = at === -1 ? words.find((word) => word.startsWith('--repo='))?.slice('--repo='.length) : words[at + 1]
  return given !== undefined && /^[\w.-]+\/[\w.-]+$/.test(given) ? given.toLowerCase() : null
}

/** The write one `gh` command makes beyond the push check's list, or null. */
function cliWrite(words: readonly string[]): CliWrite | null {
  const [command, group, sub] = words
  if (command !== 'gh') {
    return null
  }
  if (group === 'api' && sub === 'graphql' && words.some((word) => /\bmutation\b/.test(word))) {
    return { kind: '*', repo: null }
  }
  if (group === 'run' && (sub === 'rerun' || sub === 'cancel')) {
    return { kind: 'rerun', repo: repoFlag(words) }
  }
  return group === 'workflow' && sub === 'run' ? { kind: 'workflow', repo: repoFlag(words) } : null
}

/**
 * The GitHub writes a shell line's `gh` commands make that the push check leaves out: GraphQL
 * mutations through `gh api graphql`, `gh run rerun` and `gh run cancel`, and `gh workflow run`.
 */
export function cliWrites(command: string): CliWrite[] {
  return splitShell(command).all.flatMap((segment) => {
    const write = cliWrite(commandShape(segment).words)
    return write === null ? [] : [write]
  })
}
