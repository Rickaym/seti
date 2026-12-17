import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { git } from '../git.js'
import { upgradeNotes } from './notes.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** The pins of runtimes whose settings take a program of the user's, which a pin move breaks. */
const OWN_PROGRAM_PINS = ['server/src/runtimes/codex/pin.json']

/** Pin moves from before this rule; the next release's notes carry what they left unsaid. */
const BEFORE_THE_RULE = new Set([
  'abdf6cf945a828bed40a3321a341557f9511efbb',
  'd399c23b69f57ad8bb16808e4ab32c68e1135b60',
])

const shallow = await git(ROOT, 'rev-parse', '--is-shallow-repository').then(
  (answer) => answer !== 'false',
  () => true,
)

/** Each commit that changed a pin's version line, with its message. */
async function pinMoves(): Promise<{ commit: string; body: string }[]> {
  const log = await git(ROOT, 'log', '-G"version"', '--format=%H%x00%B%x01', 'HEAD', '--', ...OWN_PROGRAM_PINS)
  return log
    .split('\x01')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const [commit = '', body = ''] = entry.split('\x00')
      return { commit, body }
    })
}

describe.skipIf(shallow)('a commit that moves a runtime pin', () => {
  it('tells whoever upgrades, since an install that names its own program breaks', async () => {
    const silent = (await pinMoves()).filter(
      ({ commit, body }) => !BEFORE_THE_RULE.has(commit) && upgradeNotes(body).length === 0,
    )
    expect(silent.map(({ commit }) => commit)).toEqual([])
  })
})
