import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** Where words a user or an agent reads live: UI, server, prompts, mods and docs. */
const SCANNED = ['ui/src', 'server/src', 'shared/src', 'ea/src', 'mods', 'packages', 'docs', 'README.md']
const TEXT = /\.(?:ts|tsx|py|md|json)$/
const TESTS = /\.test\.tsx?$|\.spec\.ts$|(?:^|\/)test_[^/]*\.py$|(?:^|\/)tests?\//

/** Ways to tell someone to take an agent out of the sandbox. */
const ADVICE = [
  /\bor turn (?:the |its )?sandbox off\b/i,
  /\bturn(?:ing)? (?:the |its )?sandbox off (?:for|to|if|when|in)\b/i,
  /\bsandbox\b[^.]{0,80}\. turn it off\b/i,
  /\b(?:start|run|restart) (?:it|the agent|them|this agent) (?:without|outside) (?:the|its|Seti's) sandbox\b/i,
  /\bwithout the sandbox instead\b/i,
  /\b(?:disable|switch off) the sandbox\b/i,
  /\brunning (?:the agent|it) outside the sandbox\b/i,
]

/** The one sentence that may name leaving the sandbox, as the last resort with its consequence. */
const LAST_RESORT = 'The last resort is running the agent outside the sandbox'

function scannedFiles(): string[] {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the test lists files with the git on PATH
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...SCANNED], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => TEXT.test(file) && !TESTS.test(file) && fs.existsSync(path.join(ROOT, file)))
}

describe('advice about the sandbox', () => {
  it('never tells anyone to turn the sandbox off, outside the one last-resort sentence', () => {
    const found = scannedFiles().flatMap((file) => {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\s+/g, ' ').replaceAll(LAST_RESORT, '')
      return ADVICE.flatMap((advice) => {
        const match = advice.exec(text)
        return match === null ? [] : [`${file}: ${match[0]}`]
      })
    })
    expect(found).toEqual([])
  })

  it('keeps the last-resort sentence in one place', () => {
    const holders = scannedFiles().filter((file) =>
      fs.readFileSync(path.join(ROOT, file), 'utf8').includes(LAST_RESORT),
    )
    expect(holders).toEqual(['shared/src/failure-rules.ts'])
  })
})
