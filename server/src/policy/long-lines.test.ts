import { describe, expect, it } from 'vitest'
import { guardCommand } from '../permission-guard.js'
import { MAX_COMMAND_BYTES, MAX_COMMAND_WORDS, tooLong } from './command-size.js'
import { decideWithin, namedPathsWithin } from './decide-within.js'
import { outwardCalls } from './outward.js'
import { plainCommand } from './plain-command.js'
import { partialCommand } from './plain-partial.js'
import { CWD, HOME, claudeCall, contextOf } from './policy-fixtures.js'
import { prMentions } from './pr-mentions.js'
import { walkLine } from './shell-scope.js'
import { shellCommands } from './shell-split.js'

const numbered = (count: number, unit: (i: number) => string) => Array.from({ length: count }, (_, i) => unit(i))

/** Adversarial lines built from `count` repeats of one unit. */
const SHAPES: Record<string, (count: number) => string> = {
  assignments: (count) => [...numbered(count, (i) => `K${String(i)}=v`), 'rm -rf x'].join(' '),
  'safe assignments': (count) => ['LANG=C '.repeat(count), 'git status'].join(''),
  wrappers: (count) => ['nohup '.repeat(count), 'git push'].join(''),
  'exec wrapper words': (count) => ['sudo ', 'a '.repeat(count), 'rm -rf x'].join(''),
  evals: (count) => ['eval '.repeat(count), 'git push'].join(''),
  'nested substitutions': (count) => ['echo ', '$('.repeat(count), 'git push', ')'.repeat(count)].join(''),
  'nested quotes': (count) => ['echo ', `"'`.repeat(count), 'x', `'"`.repeat(count)].join(''),
  'unended heredocs': (count) => 'cat <<EOF\n'.repeat(count),
  'huge heredoc': (count) => ['cat > f <<EOF\n', '$(x) line\n'.repeat(count), 'EOF\n'].join(''),
  pipeline: (count) => numbered(count, () => 'git push').join(' | '),
  'cd chain': (count) => 'cd a && '.repeat(count),
  'cd list': (count) => 'cd a;'.repeat(count),
  'cd subshells': (count) => '(cd a);'.repeat(count),
  comments: (count) => "ls # don't\n".repeat(count),
  'unclosed comments': (count) => '$( #\n'.repeat(count),
  braces: (count) => ['rm -rf ', '{a,b}'.repeat(count)].join(''),
  variables: (count) => [...numbered(count, (i) => `V${String(i)}=1;`), ' ', '$(a) '.repeat(count)].join(''),
}

/** The largest count whose line stays within the size bound. */
function largestWithin(make: (count: number) => string): number {
  let count = 1
  while (!tooLong(make(count * 2))) {
    count *= 2
  }
  let step = count
  while (step >= 1) {
    if (!tooLong(make(count + step))) {
      count += step
    }
    step = Math.floor(step / 2)
  }
  return count
}

const ctx = { ...contextOf({ mode: 'bypass', classifier: false, guard: true, sandboxed: false }) }
const plain = { cwd: CWD, home: HOME, reads: () => false }
const scope = { home: HOME, roots: [CWD], protectedDirs: [`${HOME}/.ssh`], sandboxed: false }

/** Everything Seti reads a shell call with on its way to and from the user. */
function readAll(command: string): string {
  const call = claudeCall('Bash', { command })
  namedPathsWithin(call, ctx)
  const decision = decideWithin(call, ctx, 60_000)
  walkLine(command, { cwd: CWD, home: HOME }, () => undefined)
  outwardCalls(command, CWD, HOME)
  prMentions(command, CWD, HOME)
  plainCommand(command, plain)
  partialCommand(command, plain)
  shellCommands(command)
  guardCommand(command, scope)
  return decision.verdict
}

/** CPU time this process spent, in milliseconds; waiting for a busy host's cores is left out. */
const cpuMs = () => {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1000
}

/** The fastest of three runs in CPU milliseconds, and how far the heap grew over them. */
function measure(command: string): { ms: number; heapMb: number; verdict: string } {
  const heap = process.memoryUsage().heapTotal
  let ms = Infinity
  let verdict = ''
  for (let run = 0; run < 3; run += 1) {
    const started = cpuMs()
    verdict = readAll(command)
    ms = Math.min(ms, cpuMs() - started)
  }
  return { ms, heapMb: (process.memoryUsage().heapTotal - heap) / 1024 ** 2, verdict }
}

/** A quadratic reader takes many seconds and gigabytes here; a linear one under a second. */
const MAX_MS = 5000
const MAX_HEAP_MB = 256

describe('long and adversarial shell lines', () => {
  it.each(Object.entries(SHAPES))('reads %s in time and memory linear in the line', (_, make) => {
    const full = largestWithin(make)
    expect(make(full).length).toBeGreaterThan(MAX_COMMAND_BYTES / 8)
    readAll(make(Math.floor(full / 4)))
    const quarter = measure(make(Math.floor(full / 4)))
    const whole = measure(make(full))
    for (const one of [quarter, whole]) {
      expect(one.ms).toBeLessThan(MAX_MS)
      expect(one.heapMb).toBeLessThan(MAX_HEAP_MB)
    }
    expect(whole.ms).toBeLessThan(12 * quarter.ms + 20)
  })

  it.each(Object.entries(SHAPES))('asks for %s 50,000 times over without reading it', (_, make) => {
    const line = make(50_000)
    expect(tooLong(line)).toBe(true)
    const { ms, heapMb, verdict } = measure(line)
    expect(verdict).toBe('ask')
    expect(ms).toBeLessThan(MAX_MS)
    expect(heapMb).toBeLessThan(MAX_HEAP_MB)
  })

  it('counts words as well as bytes', () => {
    expect(tooLong('a '.repeat(MAX_COMMAND_WORDS - 1))).toBe(false)
    expect(tooLong('a '.repeat(MAX_COMMAND_WORDS + 1))).toBe(true)
    expect(tooLong(String.fromCharCode(0xe9).repeat(MAX_COMMAND_BYTES / 2 + 1))).toBe(true)
  })
})
