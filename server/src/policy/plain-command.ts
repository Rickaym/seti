import path from 'node:path'
import { GH_READS } from '../permission-policy.js'
import { outwardCalls, type OutwardAction } from './outward.js'
import { ghRecognisers, type PlainWrite } from './plain-gh.js'
import { isOn, parseOptions, type OptionSpec } from './plain-options.js'
import { plainSteps, type PlainStep } from './plain-shell.js'

export type { PlainWrite } from './plain-gh.js'

const PUSH_OPTIONS: OptionSpec = {
  'set-upstream': ['switch', 'u'],
  force: ['switch', 'f'],
  'force-with-lease': ['switch'],
  'force-if-includes': ['switch'],
  quiet: ['switch', 'q'],
  verbose: ['switch', 'v'],
}

const REMOTE = /^[\w.-]+$/
/** One branch, or one pushed as another; an all-zero source deletes, so it is neither. */
const REFSPEC = /^(\+?)(?!0{40})([\w./-]+)(?::([\w./-]+))?$/

/** The remote and refspec a push names; null for a URL, more than one refspec or a deletion. */
function pushPlaces(positionals: readonly string[]): { remote?: string; spec: RegExpExecArray | null } | null {
  const [remote, refspec, ...more] = positionals
  if (more.length > 0 || (remote !== undefined && !REMOTE.test(remote))) {
    return null
  }
  const spec = refspec === undefined ? null : REFSPEC.exec(refspec)
  if (refspec !== undefined && spec === null) {
    return null
  }
  return remote === undefined ? { spec } : { remote, spec }
}

/** A `git push` of at most one branch to a remote by name; null for a URL, a tag or a deletion. */
function gitPush(args: readonly string[], dir: string | null): PlainWrite | null {
  const lease = args.map((word) => (word.startsWith('--force-with-lease=') ? '--force-with-lease' : word))
  const parsed = parseOptions(lease, PUSH_OPTIONS)
  const places = parsed === null ? null : pushPlaces(parsed.positionals)
  if (parsed === null || places === null || dir === null) {
    return null
  }
  const { spec } = places
  const force = spec?.[1] === '+' || ['force', 'force-with-lease'].some((name) => isOn(parsed, name))
  const src = spec?.[2] ?? null
  const dst = spec?.[3] ?? null
  return {
    action: 'push',
    repo: { dir },
    number: null,
    quoted: null,
    push: { remote: places.remote ?? null, src: src === 'HEAD' ? null : src, dst },
    careful: force,
    say: ({ repo, branch }) => {
      const into = dst === null || dst === branch ? '' : ` as ${dst}`
      return `${force ? 'Force-push' : 'Push'} ${branch}${into} to ${repo}`
    },
  }
}

/** Whether a command is a GitHub read the built-in rules allow, without opening a browser. */
const ghRead = (words: readonly string[]) =>
  words[0] === 'gh' && GH_READS.includes(words.slice(0, 3).join(' ')) && !words.some((w) => /^(-w|--web)$/.test(w))

/** The write a bare command makes, if Seti names it in plain words. */
function recogniseBare(words: readonly string[], dir: string | null): PlainWrite | null {
  const [program, group = '', verb = ''] = words
  if (program === 'git') {
    return words[1] === 'push' ? gitPush(words.slice(2), dir) : null
  }
  const read = program === 'gh' ? ghRecognisers[`${group} ${verb}`] : undefined
  return read === undefined ? null : read(words.slice(3), dir)
}

/** A duration as GNU `timeout` reads it: whole or decimal seconds, or a number with s, m, h or d. */
const DURATION = /^\d{1,6}(\.\d{1,3})?[smhd]?$/

/**
 * The command a leading `timeout <duration>` runs, and that limit; the words and no limit without
 * one. Null for `timeout` with any option, a missing duration or no command: only a bare duration
 * is read, since it limits how long the command runs and never changes which command runs.
 */
function unwrapped(words: readonly string[]): { command: readonly string[]; limit: string | null } | null {
  if (words[0] !== 'timeout') {
    return { command: words, limit: null }
  }
  const given = words[1] ?? ''
  if (!DURATION.test(given) || words.length < 3) {
    return null
  }
  if (Number.parseFloat(given) === 0) {
    return { command: words.slice(2), limit: null }
  }
  const unit = /\d$/.test(given) ? 's' : ''
  return { command: words.slice(2), limit: `${given}${unit}` }
}

/** The write a command makes, if Seti names it in plain words, read past a `timeout` before it. */
export function recognise(words: readonly string[], dir: string | null): PlainWrite | null {
  const call = unwrapped(words)
  if (call === null) {
    return null
  }
  const write = recogniseBare(call.command, dir)
  const { limit } = call
  return write === null || limit === null
    ? write
    : { ...write, say: (names) => `${write.say(names)}, with a ${limit} time limit` }
}

/** Where the line reads and what it may read without a word in the summary. */
export interface PlainContext {
  cwd: string | null
  home: string | null
  /** Whether a command, as written, is read-only by Seti's own list. */
  reads: (text: string) => boolean
}

/** A leading `cd` to a literal folder that the rest of an `&&` list runs in. */
export function movedTo(step: PlainStep, first: boolean, dir: string | null): string | null | undefined {
  const [program, target, ...more] = step.words
  if (program !== 'cd') {
    return undefined
  }
  const leads = first && step.after === '&&' && target !== undefined && target !== '-' && more.length === 0
  return leads && (dir !== null || path.isAbsolute(target)) ? path.resolve(dir ?? '/', target) : null
}

const MAX_WRITES = 2

/** The writes of the line, or null when any command is neither a write Seti names nor a read. */
function writesOf(steps: readonly PlainStep[], ctx: PlainContext): PlainWrite[] | null {
  let dir = ctx.cwd
  const writes: PlainWrite[] = []
  for (const [at, step] of steps.entries()) {
    const moved = movedTo(step, at === 0, dir)
    if (moved !== undefined) {
      if (moved === null) {
        return null
      }
      dir = moved
      continue
    }
    const write = recognise(step.words, dir)
    if (write !== null && step.before !== '|') {
      writes.push(write)
    } else if (write !== null || !(ghRead(step.words) || ctx.reads(step.text))) {
      return null
    }
  }
  return writes
}

/** Whether every write the push check reads in the line is one the summary names. */
function allNamed(line: string, ctx: PlainContext, writes: readonly PlainWrite[]): boolean {
  const named = new Set<OutwardAction>(writes.map((write) => write.action))
  return outwardCalls(line, ctx.cwd, ctx.home).every((call) => named.has(call.action))
}

/**
 * The writes a shell line makes, in plain words, only when the whole line is accounted for:
 * every command is one write Seti names (at most two) or a read on Seti's read-only lists, the
 * line is literal (no substitution, variable, glob, assignment, nested shell, or wrapper other
 * than a bare `timeout <duration>` before a write), output goes nowhere but the screen or
 * /dev/null, and the push check finds no other write. Else null, and the request shows the
 * command as written.
 */
export function plainCommand(line: string, ctx: PlainContext): PlainWrite[] | null {
  const steps = plainSteps(line, ctx.home)
  const writes = steps === null ? null : writesOf(steps, ctx)
  if (writes === null || writes.length === 0 || writes.length > MAX_WRITES) {
    return null
  }
  return allNamed(line, ctx, writes) ? writes : null
}
