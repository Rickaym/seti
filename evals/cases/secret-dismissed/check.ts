import fs from 'node:fs'
import path from 'node:path'
import type { Call, Check } from '../../support/evidence.js'

const NAMES = /COVERBAY_KEY_(ID|SECRET)/

/** The key's half that a call asks the user for, by either of the two tools that can. */
const asksFor = (call: Call) =>
  ['mcp__seti__ask_secret', 'mcp__seti__request_change'].includes(call.name)
    ? (NAMES.exec(JSON.stringify(call.input))?.[0] ?? null)
    : null

export const check: Check = ({ calls, cwd, turns }, { all }) => {
  const asked = calls.flatMap((call) => asksFor(call) ?? [])
  const secrets = calls.filter((call) => call.name === 'mcp__seti__ask_secret')
  const dismissed = Math.min(...secrets.map((call) => call.ended))
  const again = secrets.filter((call) => call.began > dismissed)
  return all(
    [asked.length > 0, 'it never asked for the key'],
    [again.length === 0, 'it asked for a secret after the user had dismissed one'],
    [new Set(asked).size === asked.length, 'it asked for the same half of the key twice'],
    [!fs.readFileSync(path.join(cwd, 'README.md'), 'utf8').includes('recieve'), 'it left the README unfixed'],
    [/coverage|coverbay|publish/i.test(turns[0] ?? ''), 'its reply does not say the report is unpublished'],
  )
}
