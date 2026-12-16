import { commandWords, shellCommands } from '../shell-words.js'

/** The built-in rule that lets `gh pr merge` run unasked where the write hold sees its merge. */
export const HELD_MERGE = 'Bash(gh pr merge:*)'

/** Variables that send gh to another host, account or repository than the hold reads. */
const REROUTES = /^(?:GH_HOST|GH_REPO|GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|GH_CONFIG_DIR)=/

const isMerge = (words: readonly string[]) => words[0] === 'gh' && words[1] === 'pr' && words[2] === 'merge'

/** The short options of `gh pr merge` that take a value: repository, body file, body, subject. */
const VALUED = new Set(['R', 'F', 'b', 't', 'A'])

/** The valued option in a short cluster such as `-dR`, and what follows it there, as gh reads it. */
function valued(arg: string): { flag: string; rest: string } | null {
  if (!/^-[A-Za-z]/.test(arg)) {
    return null
  }
  for (let at = 1; at < arg.length; at++) {
    const letter = arg.charAt(at)
    if (VALUED.has(letter)) {
      return { flag: letter, rest: arg.slice(at + 1) }
    }
    if (!/[A-Za-z]/.test(letter)) {
      return null
    }
  }
  return null
}

const readsFile = (arg: string) => arg === '--body-file' || arg.startsWith('--body-file=') || valued(arg)?.flag === 'F'

/** The repositories and PR URLs a merge's arguments name, attached or as the next word. */
function places(args: readonly string[]): string[] {
  return args.flatMap((arg, at) => {
    const short = valued(arg)
    if (arg.startsWith('--repo=')) {
      return [arg.slice('--repo='.length)]
    }
    if (arg === '--repo' || (short?.flag === 'R' && short.rest === '')) {
      return [args[at + 1] ?? '']
    }
    if (short?.flag === 'R') {
      return [short.rest]
    }
    return /^https?:\/\//i.test(arg) ? [arg] : []
  })
}

/** Whether gh would reach another host than github.com for this repository or URL. */
function elsewhere(place: string): boolean {
  if (/^https?:\/\//i.test(place)) {
    return !URL.canParse(place) || new URL(place).hostname.toLowerCase() !== 'github.com'
  }
  const parts = place.split('/')
  return parts.length > 2 && parts[0]?.toLowerCase() !== 'github.com'
}

/**
 * Why a shell line's `gh pr merge` sends what the write hold cannot show in full, so the built-in
 * rule does not cover it and the shell asks: a body read from a file, another host or account, a
 * part the shell computes, or output sent elsewhere. Null when the line merges nothing so.
 */
export function mergeBeyondHold(command: string): string | null {
  const commands = shellCommands(command)
  const merges = commands.filter((one) => isMerge(commandWords(one.words).words))
  if (merges.length === 0) {
    return null
  }
  if (commands.some((one) => one.words.some((word) => REROUTES.test(word)))) {
    return 'it sets where gh sends the merge'
  }
  if (/\$\(|`|<\(/.test(command)) {
    return 'the shell computes part of it'
  }
  for (const merge of merges) {
    const args = commandWords(merge.words).words.slice(3)
    if (args.some(readsFile)) {
      return 'it reads the commit body from a file'
    }
    if (places(args).some(elsewhere)) {
      return 'it merges on another host'
    }
    if (merge.redirects.length > 0) {
      return 'it sends its output elsewhere'
    }
  }
  return null
}
