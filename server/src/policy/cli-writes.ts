import type { GitHubKind } from '@seti/shared'
import { commandShape } from './shell-forms.js'
import { splitShell } from './shell-split.js'

/** A GitHub write a `gh` command makes that the push check does not name, for the proxy's grant. */
export interface CliWrite {
  kind: GitHubKind | '*'
  repo: string | null
  pr?: number
}

const API_MERGE = /^\/?repos\/([\w.-]+\/[\w.-]+)\/pulls\/(\d+)\/merge$/
const GRAPHQL_MERGE = /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\b/

/** A merge a `gh api` call makes, by the REST merge endpoint or a GraphQL merge mutation. */
function apiMerge(words: readonly string[]): CliWrite | null {
  const merged = words.flatMap((word) => API_MERGE.exec(word) ?? [])
  if (merged.length > 0) {
    return { kind: 'merge', repo: (merged[1] ?? '').toLowerCase(), pr: Number(merged[2]) }
  }
  return words[2] === 'graphql' && words.some((word) => GRAPHQL_MERGE.test(word)) ? { kind: 'merge', repo: null } : null
}

/** The repository `-R` or `--repo` names, lowercased; null for the folder's. */
function repoFlag(words: readonly string[]): string | null {
  const at = words.findIndex((word) => word === '-R' || word === '--repo')
  const given = at === -1 ? words.find((word) => word.startsWith('--repo='))?.slice('--repo='.length) : words[at + 1]
  return given !== undefined && /^[\w.-]+\/[\w.-]+$/.test(given) ? given.toLowerCase() : null
}

/** The write one `gh` command makes beyond the push check's list, past assignments before it. */
function cliWrite(given: readonly string[]): CliWrite | null {
  const start = given.findIndex((word) => !/^[A-Za-z_]\w*=/.test(word))
  const words = start === -1 ? [] : given.slice(start)
  const [command, group, sub] = words
  if (command !== 'gh') {
    return null
  }
  const merge = group === 'api' ? apiMerge(words) : null
  if (merge !== null) {
    return merge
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
 * The GitHub writes a shell line's `gh` commands make that the push check leaves out or reads too
 * broadly: a merge through `gh api`, GraphQL mutations through `gh api graphql`, `gh run rerun`
 * and `gh run cancel`, and `gh workflow run`.
 */
export function cliWrites(command: string): CliWrite[] {
  return splitShell(command).all.flatMap((segment) => {
    const write = cliWrite(commandShape(segment).words)
    return write === null ? [] : [write]
  })
}
