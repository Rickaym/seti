import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('deployment defers until turns, subtasks and background commands have finished', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-idle-'))
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true })
  })
  const bin = path.join(home, '.local', 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(home, 'local-token-user'), 'test-token')
  fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\ngrep -q "Bearer test-token" || exit 1\necho "$TASKS"\n', {
    mode: 0o700,
  })
  /** @param {unknown} data */
  const check = (data) =>
    spawnSync('bash', [fileURLToPath(new URL('./wait-for-idle.sh', import.meta.url)), '0'], {
      env: {
        HOME: home,
        SETI_HOME: home,
        SETI_CREDENTIALS_DIR: home,
        PATH: process.env.PATH,
        TASKS: JSON.stringify({ data }),
      },
    }).status
  const idle = { status: 'idle', running_subtasks: [] }
  assert.equal(check([idle]), 0)
  assert.equal(check([idle, { ...idle, status: 'running' }]), 75)
  assert.equal(check([{ ...idle, running_subtasks: ['child'] }]), 75)
  assert.equal(check([{ ...idle, background_work: 1 }]), 75)
  assert.equal(check([{}]), 1)
  assert.equal(check(null), 1)
})
