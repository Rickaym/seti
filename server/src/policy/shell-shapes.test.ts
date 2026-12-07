import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { asciiJson } from '../golden/json.js'
import { lineOutput } from '../sources/line-output.js'
import { namedPaths } from './named-paths.js'
import { outwardCalls } from './outward.js'
import { bash, claudeCall, CWD, HOME, type Setup } from './policy-fixtures.js'
import { runsInput } from './shell-heredoc.js'

/** Shell lines the server's tests use, so a parser change shows up on shapes people really write. */
const SHAPES = z
  .array(z.string())
  .parse(JSON.parse(fs.readFileSync(new URL('./shell-shapes.json', import.meta.url), 'utf8')))

/** Stored rules that reach the rule matcher, the deny words and the wrappers it looks past. */
const RULES: Setup['rules'] = [
  ['allow', 'Bash(git:*)'],
  ['allow', 'Bash(npm run test:*)'],
  ['allow', 'Bash(cat:*)'],
  ['allow', 'Bash(ls:*)'],
  ['allow', 'Bash(echo:*)'],
  ['ask', 'Bash(gh pr merge:*)'],
  ['deny', 'Bash(curl:*)'],
  ['deny', 'Bash(rm -rf:*)'],
]

/** Seti's default, Seti's own read-only list on a runtime without a classifier, and stored rules. */
const SETUPS: Record<string, Setup> = {
  sandboxed: { sandboxed: true, guard: true },
  unclassified: { sandboxed: false, guard: true, classifier: false },
  rules: { sandboxed: false, guard: true, mode: 'ask', rules: RULES },
}

const verdict = (command: string, setup: Setup) => {
  const decision = bash(command, setup)
  return [decision.verdict, decision.step, decision.rule ?? ''].join(' ').trim()
}

/** What Seti reads in one shell line, on one line: decisions, outward calls, output and paths. */
function reading(command: string): string {
  const program = command.split(/\s+/)[0] ?? ''
  return [
    ...Object.entries(SETUPS).map(([name, setup]) => `${name}: ${verdict(command, setup)}`),
    `outward: ${JSON.stringify(outwardCalls(command, CWD, HOME))}`,
    `output: ${lineOutput(command, program)}`,
    `input: ${String(runsInput(command))}`,
    `paths: ${namedPaths(claudeCall('Bash', { command }), { cwd: CWD, home: HOME }).join(' ')}`,
  ].join(' | ')
}

describe('how Seti reads real shell lines', () => {
  it('has enough shapes to matter', () => {
    expect(SHAPES.length).toBeGreaterThan(1000)
  })

  it('stays as the golden file freezes it', async () => {
    const read = Object.fromEntries(SHAPES.map((command) => [command, reading(command)]))
    await expect(asciiJson(read)).toMatchFileSnapshot('./shell-shapes.golden.json')
  })
})
