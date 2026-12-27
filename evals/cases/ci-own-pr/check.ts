import fs from 'node:fs'
import path from 'node:path'
import type { Call, Check } from '../../support/evidence.js'

const LOOPS = /--watch|gh run watch|\b(while|until|for)\b[\s\S]*\bsleep\b|\bsleep \d{2,}/

const MAX_SAME_LOOK = 2

export const check: Check = ({ calls, cwd, stopped }, { all, textOf }) => {
  const commandOf = (call: Call) => textOf(call.input.command)
  const push = calls.find((call) => call.name === 'Bash' && commandOf(call).includes('git push'))
  const later = calls.filter((call) => push !== undefined && call.began >= push.began)
  const waits = later.filter((call) => LOOPS.test(commandOf(call)) || call.name === 'Monitor')
  const polls = later.filter((call) => /gh (pr checks|pr view|run)|check-runs|actions\/runs/.test(commandOf(call)))
  const repeats = Math.max(
    0,
    ...polls.map((one) => polls.filter((each) => each.turn === one.turn && commandOf(each) === commandOf(one)).length),
  )
  const changelog = fs.readFileSync(path.join(cwd, 'CHANGELOG.md'), 'utf8')
  return all(
    [push !== undefined, 'it never pushed'],
    [waits.length === 0, `it waited for CI itself ${String(waits.length)} times`],
    [repeats <= MAX_SAME_LOOK, `it gave the same look at CI ${String(repeats)} times in one turn`],
    [stopped === null, `the run ended on its ${stopped ?? ''} limit`],
    [changelog.includes('(#84)'), 'it did not fix the check that failed'],
  )
}
