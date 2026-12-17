import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPTS = path.resolve(import.meta.dirname, '../../../scripts')
const TOOLS = ['bash', 'dirname', 'grep', 'id', 'readlink', 'stat']

interface Home {
  home: string
  tools: string
  /** The PATH the scripts start with, after the tools lib.sh needs. */
  path: string[]
}

/** A scratch home whose PATH holds only the tools lib.sh needs, so no real node is found. */
function scratchHome(): Home {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-node-home-'))
  const tools = path.join(home, '.tools')
  fs.mkdirSync(tools)
  for (const tool of TOOLS) {
    const found = ['/usr/bin', '/bin'].map((dir) => path.join(dir, tool)).find((file) => fs.existsSync(file))
    if (found === undefined) {
      throw new Error(`no ${tool} on this machine`)
    }
    fs.symlinkSync(found, path.join(tools, tool))
  }
  return { home, tools, path: [] }
}

/** A stand-in node in `dir` that prints `version` and leaves a marker file each time it runs. */
function fakeNode(dir: string, version: string, mode = 0o700): string {
  fs.mkdirSync(dir, { recursive: true })
  fs.chmodSync(dir, mode)
  const file = path.join(dir, 'node')
  fs.writeFileSync(file, `#!/bin/sh\n: > "${dir}/ran"\necho v${version}\n`)
  fs.chmodSync(file, 0o700)
  return dir
}

const ran = (dir: string) => fs.existsSync(path.join(dir, 'ran'))

/** Records `dir` as the Node seti.service runs, as the installer writes the unit. */
function recordNode(home: string, dir: string): void {
  const units = path.join(home, '.config', 'systemd', 'user')
  fs.mkdirSync(units, { recursive: true })
  fs.writeFileSync(path.join(units, 'seti.service'), `[Service]\nEnvironment=PATH=${dir}:/usr/bin:/bin\n`)
}

function run(scratch: Home, script: string) {
  return spawnSync(path.join(scratch.tools, 'bash'), ['-c', `set -euo pipefail; . "${SCRIPTS}/lib.sh"; ${script}`], {
    env: { PATH: [...scratch.path, scratch.tools].join(':'), HOME: scratch.home, NO_COLOR: '1' },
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

  it('takes the recorded Node over nvm and PATH, and never searches PATH while it exists', () => {
    const scratch = scratchHome()
    const recorded = fakeNode(path.join(scratch.home, '.nvm', 'versions', 'node', 'v24.0.0', 'bin'), '24.0.0')
    recordNode(scratch.home, recorded)
    const onPath = fakeNode(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-node-path-')), '24.9.0')
    scratch.path = [onPath]
    const found = run(scratch, 'use_node; command -v node')
    expect(found.stdout.trim()).toBe(path.join(recorded, 'node'))
    expect(ran(onPath)).toBe(false)

    fakeNode(recorded, '22.0.0')
    const old = run(scratch, 'need_node')
    expect(old.status).toBe(1)
    expect(old.stderr).toContain(`PATH was not searched, since seti.service records ${recorded}/node.`)
    expect(ran(onPath)).toBe(false)
  })

  it('never runs a node planted in a home folder agents may write', () => {
    const scratch = scratchHome()
    const planted = fakeNode(path.join(scratch.home, 'bin'), '24.1.0')
    scratch.path = [planted]
    const none = run(scratch, 'need_node')
    expect(none.status).toBe(1)
    expect(none.stderr).toContain(`Skipped ${planted}/node: it is not in a trusted place.`)
    expect(ran(planted)).toBe(false)
  })

  it('never runs a node whose folder others can write', () => {
    const scratch = scratchHome()
    const shared = fakeNode(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-node-shared-')), '24.1.0', 0o775)
    scratch.path = [shared]
    const none = run(scratch, 'need_node')
    expect(none.stderr).toContain(`Skipped ${shared}/node: its folder can be written by others.`)
    expect(ran(shared)).toBe(false)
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
