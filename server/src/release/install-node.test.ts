import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPTS = path.resolve(import.meta.dirname, '../../../scripts')
const TOOLS = ['bash', 'dirname', 'grep']

interface Home {
  home: string
  tools: string
}

/** A scratch home whose PATH holds only the tools lib.sh needs, so no real node is found. */
function scratchHome(): Home {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-node-home-'))
  const tools = path.join(home, 'tools')
  fs.mkdirSync(tools)
  for (const tool of TOOLS) {
    const found = ['/usr/bin', '/bin'].map((dir) => path.join(dir, tool)).find((file) => fs.existsSync(file))
    if (found === undefined) {
      throw new Error(`no ${tool} on this machine`)
    }
    fs.symlinkSync(found, path.join(tools, tool))
  }
  return { home, tools }
}

/** A stand-in node in `dir` that prints `version` for --version. */
function fakeNode(dir: string, version: string): string {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'node')
  fs.writeFileSync(file, `#!/bin/sh\necho v${version}\n`, { mode: 0o755 })
  return dir
}

function run({ home, tools }: Home, script: string) {
  return spawnSync(path.join(tools, 'bash'), ['-c', `set -euo pipefail; . "${SCRIPTS}/lib.sh"; ${script}`], {
    env: { PATH: tools, HOME: home, NO_COLOR: '1' },
    encoding: 'utf8',
  })
}

describe('the scripts find a Node they can use', () => {
  it("prefers nvm's newest Node 24 over an older node first on PATH", () => {
    const scratch = scratchHome()
    fakeNode(path.join(scratch.home, '.local', 'bin'), '22.11.0')
    const versions = path.join(scratch.home, '.nvm', 'versions', 'node')
    fakeNode(path.join(versions, 'v24.3.0', 'bin'), '24.3.0')
    const newest = fakeNode(path.join(versions, 'v24.10.1', 'bin'), '24.10.1')
    const found = run(scratch, 'use_node; command -v node')
    expect(found.status, found.stderr).toBe(0)
    expect(found.stdout.trim()).toBe(path.join(newest, 'node'))
  })

  it('prefers the Node seti.service runs, as the installer recorded it', () => {
    const scratch = scratchHome()
    const recorded = fakeNode(path.join(scratch.home, 'node-24', 'bin'), '24.0.0')
    fakeNode(path.join(scratch.home, '.nvm', 'versions', 'node', 'v24.10.1', 'bin'), '24.10.1')
    const units = path.join(scratch.home, '.config', 'systemd', 'user')
    fs.mkdirSync(units, { recursive: true })
    const unit = `[Service]\nEnvironment=PATH=${recorded}:${scratch.home}/.local/bin:/usr/bin:/bin\n`
    fs.writeFileSync(path.join(units, 'seti.service'), unit)
    const found = run(scratch, 'use_node; command -v node')
    expect(found.stdout.trim()).toBe(path.join(recorded, 'node'))
  })

  it('names each Node it found, where, and the one command that fixes it', () => {
    const scratch = scratchHome()
    const old = fakeNode(path.join(scratch.home, '.local', 'bin'), '22.11.0')
    const none = run(scratch, 'need_node')
    expect(none.status).toBe(1)
    expect(none.stderr).toContain('Seti needs Node.js 24.')
    expect(none.stderr).toContain(`Found Node 22.11.0 at ${old}/node, older than 24.`)
    expect(none.stderr).toContain(`Fix: bash ${path.dirname(SCRIPTS)}/scripts/install.sh, which installs it with nvm`)

    fs.mkdirSync(path.join(scratch.home, '.nvm'), { recursive: true })
    fs.writeFileSync(path.join(scratch.home, '.nvm', 'nvm.sh'), 'nvm() { :; }\n')
    expect(run(scratch, 'need_node').stderr).toContain('Fix: nvm install 24')
  })
})
