import path from 'node:path'
import type { LoginKind } from '@seti/shared'
import { spend, withinBudget } from './policy/budget.js'
import { commandShape } from './policy/shell-forms.js'
import { shellCommands } from './policy/shell-split.js'
import { networkFindings } from './reach-evidence-network.js'
import { looksLikeFile, pathFinding, type Finding, type PathPlaces } from './reach-evidence-paths.js'

/** How long one shell line may take to read; a line past it adds nothing. */
const LINE_BUDGET_MS = 50

/** A line longer than this is not read, nor more words of a command, nor more of a word. */
const LINE_CHARS = 16 * 1024
const MAX_ARGS = 256
const WORD_CHARS = 1024

const LOGINS: Readonly<Record<string, LoginKind>> = {
  gh: 'gh',
  aws: 'aws',
  gcloud: 'gcloud',
  gsutil: 'gcloud',
  bq: 'gcloud',
  az: 'az',
  kubectl: 'kubectl',
  helm: 'kubectl',
  k9s: 'kubectl',
}

const DOCKER = new Set(['docker', 'docker-compose', 'podman', 'nerdctl'])

/** Words before the program that run it unchanged: wrappers, their options and assignments. */
const LEADING = new Set(['sudo', 'doas', 'env', 'exec', 'nohup', 'time', 'command', 'builtin', 'npx', 'bunx'])

/** Programs that write every path they name, and those that write only their last. */
const WRITES_ALL = new Set(['rm', 'rmdir', 'mkdir', 'touch', 'tee', 'ln', 'chmod', 'chown', 'truncate', 'unlink'])
const WRITES_LAST = new Set(['cp', 'mv', 'install', 'rsync'])

/** The program and its arguments, past wrappers, their options and variable assignments. */
function programWords(words: readonly string[]): { program: string; args: string[] } {
  let at = 0
  while (at < words.length) {
    const word = words[at] ?? ''
    const wrapper = LEADING.has(word) || (at > 0 && LEADING.has(words[at - 1] ?? '') && word.startsWith('-'))
    if (!wrapper && !/^[A-Za-z_]\w*=/.test(word)) {
      break
    }
    at += 1
  }
  const [program = '', ...args] = words.slice(at)
  return { program: path.basename(program), args }
}

/** The path a word names, or after an option's `=`; null when it names none. */
function pathWord(word: string): string | null {
  const value = word.startsWith('-') ? word.slice(word.indexOf('=') + 1) : word
  if (value === word && word.startsWith('-')) {
    return null
  }
  return value.startsWith('/') || value === '~' || value.startsWith('~/') ? value : null
}

function pathFindings(program: string, args: readonly string[], places: PathPlaces): Finding[] {
  const paths = args.flatMap((word) => pathWord(word) ?? [])
  const writes = (index: number) =>
    WRITES_ALL.has(program) ||
    (WRITES_LAST.has(program) && index === paths.length - 1) ||
    (program === 'sed' && args.some((arg) => arg === '-i' || arg.startsWith('--in-place')))
  return paths.flatMap((given, index) => {
    const found = pathFinding(given, places, { write: writes(index), file: looksLikeFile(given) })
    return found === null ? [] : [found]
  })
}

function programFindings(program: string): Finding[] {
  const login = LOGINS[program]
  if (login !== undefined) {
    return [{ kind: 'login', name: login, write: false }]
  }
  return DOCKER.has(program) ? [{ kind: 'docker', name: 'docker', write: false }] : []
}

/** What one command of a line uses that the sandbox refuses or changes. */
function commandFindings(command: string, places: PathPlaces): Finding[] {
  const shape = commandShape(command)
  const { program, args: all } = programWords(shape.words)
  if (program === '') {
    return []
  }
  const args = all.slice(0, MAX_ARGS).map((arg) => {
    spend()
    return arg.slice(0, WORD_CHARS)
  })
  const redirected = shape.redirects.flatMap((redirect) => {
    const found = pathFinding(redirect.target, places, { write: redirect.dir === 'out', file: true })
    return found === null ? [] : [found]
  })
  return [
    ...programFindings(program),
    ...networkFindings(program, args),
    ...pathFindings(program, args, places),
    ...redirected,
  ]
}

/**
 * What a shell line the agent ran uses that the sandbox refuses or changes, nested commands
 * included; a line too long or deep to read in time adds nothing.
 */
export const shellFindings = (line: string, places: PathPlaces): Finding[] =>
  line.length > LINE_CHARS
    ? []
    : (withinBudget(LINE_BUDGET_MS, () => shellCommands(line).flatMap((command) => commandFindings(command, places))) ??
      [])
