import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../deploy/health-check.sh', import.meta.url))

/**
 * Runs the check with no wait against a Seti that never answers, under a fake systemctl.
 * @param {import('node:test').TestContext} t
 * @param {{ unit: string, restarts: number[] }} service the restart counts it reports, in turn
 */
function check(t, { unit, restarts }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-health-'))
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true })
  })
  const counts = path.join(home, 'counts')
  fs.writeFileSync(counts, `${restarts.join('\n')}\n`)
  fs.writeFileSync(path.join(home, 'curl'), '#!/bin/sh\nprintf 000\nexit 7\n', { mode: 0o700 })
  const systemctl = `#!/bin/sh\nhead -n 1 "${counts}"\nsed -i 1d "${counts}"\n`
  fs.writeFileSync(path.join(home, 'systemctl'), systemctl, { mode: 0o700 })
  const run = spawnSync('bash', [SCRIPT, '3'], {
    encoding: 'utf8',
    env: { HOME: home, PATH: `${home}${path.delimiter}${process.env.PATH ?? ''}`, SETI_UNIT: unit },
  })
  return { status: run.status, stderr: run.stderr.trim() }
}

test('a service that keeps crashing ends the wait before its time is up', (t) => {
  const { status, stderr } = check(t, { unit: 'seti.service', restarts: [2, 7] })
  assert.equal(status, 1)
  assert.equal(stderr, 'seti.service crashed 5 times before it answered /api/ping')
})

test('restarts from before the check, or a few during it, do not end the wait', (t) => {
  const { status, stderr } = check(t, { unit: 'seti.service', restarts: [9, 10, 11, 12, 13] })
  assert.equal(status, 1)
  assert.equal(stderr, 'Seti did not answer /api/ping within 3s')
})

test('without a service the check waits its whole time', (t) => {
  const { status, stderr } = check(t, { unit: '', restarts: [0, 50] })
  assert.equal(status, 1)
  assert.equal(stderr, 'Seti did not answer /api/ping within 3s')
})
