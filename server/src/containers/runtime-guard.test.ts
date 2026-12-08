import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { RUNTIME_GUARD, RUNTIME_WRAPPER } from './runtime-guard.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-runtime-guard-'))
const guard = path.join(root, 'guard.cjs')
fs.writeFileSync(guard, RUNTIME_GUARD)
const ALL = ['CAP_CHOWN', 'CAP_NET_ADMIN', 'CAP_NET_RAW', 'CAP_SYS_ADMIN']
const SETS = { bounding: ALL, effective: ALL, permitted: ALL }
const KEPT = { bounding: ['CAP_CHOWN'], effective: ['CAP_CHOWN'], permitted: ['CAP_CHOWN'] }

/** A fake runc that logs its arguments and answers `state` with the bundle given. */
function fakeRunc(bundle: string): { file: string; log: string } {
  const file = path.join(root, `runc-${path.basename(bundle)}`)
  const log = `${file}.log`
  const state = JSON.stringify({ bundle })
  fs.writeFileSync(
    file,
    `#!/bin/sh\necho "$@" >> ${log}\ncase " $* " in *" state "*) echo '${state}' ;; esac\nexit 0\n`,
    {
      mode: 0o755,
    },
  )
  return { file, log }
}

function bundleWith(name: string, namespaces: unknown[]): string {
  const dir = path.join(root, name)
  fs.mkdirSync(dir)
  const spec = { process: { capabilities: SETS }, linux: { namespaces } }
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(spec))
  return dir
}

const capsOf = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as { process: { capabilities: unknown } }
const runGuard = (runc: string, args: string[]) => spawnSync(process.execPath, [guard, runc, ...args])
const GLOBALS = ['--root', '/run/x', '--log', '/run/log.json', '--log-format', 'json']

describe("the engine's runtime guard", () => {
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('drops the network capabilities of a container in the shared network, here or joined by path', () => {
    for (const [name, namespaces] of [
      ['host', [{ type: 'pid' }]],
      ['joined', [{ type: 'network', path: '/proc/self/ns/net' }]],
      ['gone', [{ type: 'network', path: '/proc/999999999/ns/net' }]],
    ] as const) {
      const bundle = bundleWith(name, [...namespaces])
      const { file } = fakeRunc(bundle)
      expect(runGuard(file, [...GLOBALS, 'create', '--bundle', bundle, 'c1']).status).toBe(0)
      expect(capsOf(path.join(bundle, 'config.json')).process.capabilities).toEqual(KEPT)
    }
  })

  it('leaves a container with a network of its own as Docker made it', () => {
    const bundle = bundleWith('bridge', [{ type: 'network' }])
    const { file } = fakeRunc(bundle)
    expect(runGuard(file, [...GLOBALS, 'create', `--bundle=${bundle}`, 'c2']).status).toBe(0)
    expect(capsOf(path.join(bundle, 'config.json')).process.capabilities).toEqual(SETS)
  })

  it('drops them from a privileged exec in a shared-network container, and refuses exec --cap', () => {
    const bundle = bundleWith('exec', [])
    const { file } = fakeRunc(bundle)
    const proc = path.join(root, 'process.json')
    fs.writeFileSync(proc, JSON.stringify({ capabilities: SETS }))
    expect(runGuard(file, [...GLOBALS, 'exec', '--process', proc, '--detach', 'c3']).status).toBe(0)
    expect(JSON.parse(fs.readFileSync(proc, 'utf8'))).toEqual({ capabilities: KEPT })
    expect(runGuard(file, [...GLOBALS, 'exec', '--cap', 'CAP_NET_ADMIN', 'c3', 'sh']).status).toBe(1)
  })

  it('runs runc only after the guard passes', () => {
    const bundle = bundleWith('wrapped', [])
    const { file, log } = fakeRunc(bundle)
    const wrapper = path.join(root, 'wrapper')
    fs.writeFileSync(wrapper, RUNTIME_WRAPPER({ node: process.execPath, guard, runc: file }), { mode: 0o755 })
    expect(spawnSync(wrapper, ['create', '--bundle', bundle, 'c4']).status).toBe(0)
    expect(fs.readFileSync(log, 'utf8')).toBe(`create --bundle ${bundle} c4\n`)
    expect(spawnSync(wrapper, ['create', '--bundle', path.join(root, 'missing'), 'c5']).status).toBe(1)
    expect(fs.readFileSync(log, 'utf8')).toBe(`create --bundle ${bundle} c4\n`)
  })
})
