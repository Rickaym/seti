import os from 'node:os'
import path from 'node:path'
import type { HookCallback, HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk'
import { bracePaths } from './brace-paths.js'
import { beneath } from './path-within.js'
import { plainForm } from './plain-form.js'
import { protectedWrite } from './protected-writes.js'
import { ownBySandbox, type SandboxDirs } from './sandbox-own-dirs.js'
import { named, walkCommands } from './shell-commands.js'
import { Folders } from './shell-folders.js'
import { commandWords, expandHome, shellCommands, type SimpleCommand } from './shell-words.js'

/** Where an agent may remove or write trees: its own directories and the temporary one. */
export interface GuardScope {
  home: string
  /** The agent's working directory, repos, added directories and workspace. */
  roots: readonly string[]
  /** Credentials no shell command of an agent writes under. */
  protectedDirs: readonly string[]
  /** Bwrap holds the agent, so commands that run other programs need no backstop. */
  sandboxed: boolean
  /** The sandbox's private home and /tmp, which are the agent's own too, when Seti knows them. */
  sandboxDirs?: SandboxDirs | null
  /** The sandbox shares this machine's network, so what a command runs is not held to the proxy. */
  hostNetwork?: boolean
}

/** Bwrap holds the agent on its own network, where a program a command starts reaches nothing new. */
const closedIn = (scope: GuardScope) => scope.sandboxed && scope.hostNetwork !== true

const KILL_BY_NAME = /(^|[\s;&|(`$'"])(pkill|killall)(\s|$)/
const COMPUTED = /[$`]/
const KILL_REFUSED =
  'Agents do not kill processes by name, which can stop other agents and Seti; kill a PID you started, ' +
  'which $! holds right after. Write text that only mentions such a command with a file edit.'
/** What to do instead when a path is refused. */
const BY_PATH = 'Name it by literal path, without variables, inside your working directory or /tmp.'
const GLOB = /[*?[]/
const KILLERS = new Set(['pkill', 'killall', 'killall5'])
const LOOKUPS = new Set(['pgrep', 'pidof'])

const isRecursive = (flag: string) =>
  flag === '--recursive' || (/^-[A-Za-z]+$/.test(flag) && (flag.includes('r') || flag.includes('R')))

const tmpRoots = () => [...new Set(['/tmp', os.tmpdir()])]

/** Why touching `target`, or a path its braces name, is refused; null when all are the agent's. */
function pathProblem(target: string, cwd: string | null, scope: GuardScope): string | null {
  const paths = bracePaths(target)
  return paths === null
    ? `${target} names too many paths for Seti to check`
    : (paths.map((one) => onePathProblem(one, cwd, scope)).find((found) => found !== null) ?? null)
}

function onePathProblem(target: string, cwd: string | null, scope: GuardScope): string | null {
  if (COMPUTED.test(target)) {
    return `${target} is made by a variable or command, so Seti cannot tell where it points`
  }
  const literal = GLOB.test(target) ? target.slice(0, target.search(GLOB)) : target
  const expanded = expandHome(literal, scope.home)
  if (expanded.startsWith('~')) {
    return `${target} is in a home folder Seti cannot tell`
  }
  if (!path.isAbsolute(expanded) && cwd === null) {
    const relative = path.normalize(expanded)
    return relative === '.' || relative === '' || relative.startsWith('..')
      ? `${target} leaves the working directory`
      : null
  }
  const resolved = path.resolve(cwd ?? '/', expanded)
  const dirs = scope.sandboxed ? (scope.sandboxDirs ?? null) : null
  const own = dirs !== null && ownBySandbox(resolved, GLOB.test(target), dirs)
  const allowed = own || [...scope.roots, ...tmpRoots()].some((root) => beneath(resolved, root))
  return allowed ? null : `${target} is outside the agent's directories`
}

function removals(command: SimpleCommand, cwd: string | null, scope: GuardScope): string | null {
  if (command.xargs) {
    return `xargs rm refused: Seti cannot see what it removes. ${BY_PATH}`
  }
  const args = command.words.slice(1)
  if (!args.filter((word) => word.startsWith('-')).some(isRecursive)) {
    return null
  }
  const problem = args
    .filter((word) => !word.startsWith('-'))
    .map((target) => pathProblem(target, cwd, scope))
    .find((found) => found !== null)
  return problem === undefined ? null : `rm -r refused: ${problem}. ${BY_PATH}`
}

/** Programs whose `--output` names a format or fields, never a file, with the values it takes. */
const OUTPUT_FORMATS = new Map([
  ['aws', new Set(['json', 'text', 'table', 'yaml', 'yaml-stream'])],
  ['az', new Set(['json', 'jsonc', 'none', 'table', 'tsv', 'yaml', 'yamlc'])],
  ['kubectl', new Set(['json', 'name', 'wide', 'yaml'])],
  ['df', new Set(['source', 'fstype', 'size', 'used', 'avail', 'pcent', 'target'])],
])

/** Where `--output` sends a file, which must stay in the agent's directories. */
function outputs(words: readonly string[], cwd: string | null, scope: GuardScope): string | null {
  const targets = words.flatMap((word, index) => {
    if (word.startsWith('--output=')) {
      return [word.slice('--output='.length)]
    }
    return word === '--output' ? [words[index + 1] ?? ''] : []
  })
  const formats = OUTPUT_FORMATS.get(words[0] ?? '')
  const problem = targets
    .filter((target) => formats?.has(target) !== true)
    .map((target) => pathProblem(target, cwd, scope))
    .find((found) => found !== null)
  return problem === undefined ? null : `--output refused: ${problem}. ${BY_PATH}`
}

const FIND_RUNS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete'])
const RG_RUNS = /^--pre(-glob)?(=|$)/

/** Commands that run other programs or delete trees through a flag; bwrap holds a sandboxed one. */
function runsOthers(words: readonly string[], scope: GuardScope): string | null {
  const [name, ...args] = words
  if (name === 'git' && args.includes('clean') && args.some((arg) => /^-[a-zA-Z]*f/.test(arg))) {
    return 'git clean -f refused: it deletes untracked and ignored files, which may be the only copy. Remove the files you made by path.'
  }
  if (closedIn(scope)) {
    return null
  }
  if (name === 'find' && args.some((arg) => FIND_RUNS.has(arg))) {
    return 'find -exec and -delete refused outside the sandbox; list the files, then act on them by path.'
  }
  if ((name === 'rg' || name === 'ripgrep') && args.some((arg) => RG_RUNS.test(arg))) {
    return 'rg --pre refused outside the sandbox: it runs a program on every file.'
  }
  if (name === 'gh' && args.some((arg) => arg === '--web' || arg.startsWith('--web='))) {
    return 'gh --web refused outside the sandbox: it starts a browser program.'
  }
  return null
}

/** `rsync --delete` removes what the source lacks from its destination, the last path it names. */
function rsyncDeletes(words: readonly string[], cwd: string | null, scope: GuardScope): string | null {
  if (!words.some((word) => word.startsWith('--del'))) {
    return null
  }
  const target = words.slice(1).findLast((word) => !word.startsWith('-')) ?? ''
  const problem = pathProblem(target, cwd, scope)
  return problem === null ? null : `rsync --delete refused: ${problem}. ${BY_PATH}`
}

/** `kill -1` signals every process the user runs, Seti and other agents included. */
function killsAll(words: readonly string[]): boolean {
  const [, first = '', ...rest] = words
  if (first === '-s' || first === '-n') {
    return rest.slice(1).includes('-1')
  }
  return (first.startsWith('-') ? rest : words.slice(1)).includes('-1')
}

/** A program the guard cannot name, run with a recursive flag, is read as the rm it may be. */
const computedRemoval = (words: readonly string[]) =>
  COMPUTED.test(words[0] ?? '') && words.slice(1).some((word) => word.startsWith('-') && isRecursive(word))

function segmentProblem(command: SimpleCommand, cwd: string | null, scope: GuardScope): string | null {
  const [name = '', ...args] = command.words
  if (KILLERS.has(name) || (name === 'fuser' && args.some((arg) => /^-\w*k/.test(arg)))) {
    return KILL_REFUSED
  }
  if (name === 'kill' && killsAll(command.words)) {
    return 'kill -1 refused: it signals every process the user runs, Seti and other agents included.'
  }
  if (name === 'rm' || computedRemoval(command.words)) {
    return removals(command, cwd, scope)
  }
  if (name === 'rsync') {
    return rsyncDeletes(command.words, cwd, scope)
  }
  return outputs(command.words, cwd, scope) ?? runsOthers(command.words, scope)
}

/** A process list from pgrep or pidof that a kill in the same line acts on: a kill by name. */
const killsByLookup = (commands: readonly SimpleCommand[]) =>
  commands.some((one) => LOOKUPS.has(one.words[0] ?? '')) && commands.some((one) => one.words[0] === 'kill')

/** Words an alias defined earlier in the line stands for, put in place of its name. */
function unaliased(simple: SimpleCommand, aliases: Map<string, string[]>): SimpleCommand {
  const [name = '', ...args] = simple.words
  const words = aliases.get(name)
  return words === undefined ? simple : { ...simple, words: [...words, ...args] }
}

function learnAliases(words: readonly string[], aliases: Map<string, string[]>): void {
  for (const definition of words.slice(1)) {
    const at = definition.indexOf('=')
    if (at > 0) {
      const value = shellCommands(definition.slice(at + 1))[0]?.words ?? []
      aliases.set(
        definition.slice(0, at),
        value.map((word, i) => (i === 0 ? path.basename(word) : word)),
      )
    }
  }
}

function segmentsCheck(command: string, scope: GuardScope): string | null {
  const aliases = new Map<string, string[]>()
  const commands: SimpleCommand[] = []
  let found: string | null = null
  walkCommands(command, new Folders(scope.home), (given, folders) => {
    commands.push(given)
    const simple = unaliased(given, aliases)
    if (simple.words[0] === 'alias') {
      learnAliases(simple.words, aliases)
    } else if (found === null && simple.words[0] !== 'cd') {
      found = segmentProblem(simple, folders.cwd, scope) ?? (folders.unsure ? strayProblem(simple) : null)
    }
    return simple.words
  })
  return killsByLookup(commands) ? KILL_REFUSED : found
}

/** All of the folder a command runs in: `.`, `*`, `./*`, `.*`. */
const WHOLE_FOLDER = /^(?:\.\/+)*\.?(?:$|[*?[])/

/** Why a delete of the whole folder is refused after a `cd` that may have failed, or null. */
function strayProblem(simple: SimpleCommand): string | null {
  const [name = '', ...args] = simple.words
  const paths = args.filter((arg) => !arg.startsWith('-'))
  const deletes = name === 'rm' && args.some((arg) => arg.startsWith('-') && isRecursive(arg))
  const syncs = name === 'rsync' && args.some((arg) => arg.startsWith('--del'))
  const emptied = [...(deletes ? paths : []), ...(syncs ? paths.slice(-1) : [])]
  if (!emptied.some((arg) => (bracePaths(arg) ?? []).some((one) => WHOLE_FOLDER.test(one)))) {
    return null
  }
  return `${name} refused: the cd before it may fail, and it would then empty another folder. Join them with &&.`
}

/** Text in quotes runs only through a shell or eval; elsewhere it is a message or an argument. */
const RUNS_QUOTED = /(^|\s)(eval|sh|bash|zsh|dash)(\s|$)/
const QUOTED = /'[^']*'|"[^"]*"/g

/** The command as it runs: quoted text dropped unless a shell or eval may run it. */
const runnable = (command: string) => (RUNS_QUOTED.test(command) ? command : command.replace(QUOTED, "''"))

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])
const NESTING = 3

/** The script a `sh -c` or `eval` runs, as the shell hands it over, or null for other commands. */
function scriptOf([program, ...args]: readonly string[]): string | null {
  if (program === 'eval') {
    return args.join(' ')
  }
  const flag = SHELLS.has(program ?? '') ? args.findIndex((arg) => /^-\w+$/.test(arg) && arg.includes('c')) : -1
  return flag === -1 ? null : (args[flag + 1] ?? null)
}

/** Scripts a shell -c or eval runs, which the guard checks as commands of their own. */
const innerScripts = (command: string) => [
  ...new Set(
    shellCommands(command)
      .flatMap((one) => scriptOf(named(commandWords(one.words)).words) ?? [])
      .filter((script) => script !== ''),
  ),
]

function guardAt(command: string, scope: GuardScope, depth: number): string | null {
  if (KILL_BY_NAME.test(runnable(command))) {
    return KILL_REFUSED
  }
  if (/(^|[\s;&|(])(GH_)?BROWSER=/.test(command) && !closedIn(scope)) {
    return 'Setting BROWSER or GH_BROWSER refused outside the sandbox: it names a program to run.'
  }
  const own = segmentsCheck(command, scope) ?? protectedWrite(command, scope)
  if (own !== null || depth >= NESTING) {
    return own
  }
  return innerScripts(command)
    .map((script) => guardAt(script, scope, depth + 1))
    .reduce<string | null>((found, next) => found ?? next, null)
}

/** Why Seti refuses the command whatever the permission rules say, or null when it does not. */
export function guardCommand(command: string, scope: GuardScope): string | null {
  const refused = guardAt(command, scope, 0)
  const plain = refused === null ? command : plainForm(command)
  return plain === command ? refused : guardAt(plain, scope, 0)
}

const commandOf = (input: unknown): string | null =>
  typeof input === 'object' && input !== null && 'command' in input && typeof input.command === 'string'
    ? input.command
    : null

/** True when the guard refuses the call, which then never runs. */
export function guardRefuses(tool: string, input: unknown, scope: GuardScope): boolean {
  const command = tool === 'Bash' ? commandOf(input) : null
  return command !== null && guardCommand(command, scope) !== null
}

/** Called with each command the guard refuses and why. */
type Refused = (command: string, reason: string) => Promise<void>

/** A PreToolUse hook that refuses guarded shell commands before any rule or prompt sees them. */
export function bashGuard(scope: GuardScope, refused: Refused): HookCallbackMatcher {
  const hook: HookCallback = async (input) => {
    const command = input.hook_event_name === 'PreToolUse' ? commandOf(input.tool_input) : null
    const reason = command === null ? null : guardCommand(command, scope)
    if (command === null || reason === null) {
      return {}
    }
    await refused(command, reason)
    return {
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }
  }
  return { matcher: 'Bash', hooks: [hook] }
}
