import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { admitStart, clearStop, dfBytes, stoppedFor, underFloor } from './budget.js'
import { pullGate } from './scripts.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-budget-'))
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const fullDisk = () =>
  vi.spyOn(fs, 'statfsSync').mockReturnValue(Object.assign(fs.statfsSync(root), { bavail: 5, blocks: 100 }))

describe("an engine's storage", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  it('adds the sizes docker system df prints', () => {
    expect(dfBytes('1.5GB\n200MB\n0B\n12.3kB (100%)\n')).toBe(1.5e9 + 2e8 + 12300)
  })

  it('counts a disk whose free space cannot be read as under the floor', () => {
    expect(underFloor(path.join(root, 'missing'))).toBe(true)
    expect(underFloor(root)).toBe(false)
  })

  it('keeps an engine stopped for a full disk until the disk has room, and says why', () => {
    const dir = path.join(root, 'floor')
    fs.mkdirSync(dir)
    fullDisk()
    expect(() => {
      admitStart(dir)
    }).toThrow('The disk that holds its storage has under 10 percent free')
    expect(stoppedFor(dir)?.kind).toBe('floor')
    vi.restoreAllMocks()
    admitStart(dir)
    expect(stoppedFor(dir)).toBeNull()
  })

  it('keeps an engine stopped for its storage cap until Docker goes off', () => {
    const dir = path.join(root, 'cap')
    fs.mkdirSync(path.join(dir, 'engine'), { recursive: true })
    const stop = { kind: 'cap', why: 'Its containers, images and volumes passed 20 GB', lever: 'Turn it off' }
    fs.writeFileSync(path.join(dir, 'engine', 'stopped.json'), JSON.stringify(stop))
    expect(() => {
      admitStart(dir)
    }).toThrow('passed 20 GB. Turn it off')
    expect(() => {
      admitStart(dir)
    }).toThrow('passed 20 GB')
    clearStop(dir)
    admitStart(dir)
  })
})

describe("the engine's pull gate", () => {
  /** Runs the gate with a stat that prints `free total`, or fails, and a socat that says it ran. */
  function gate(statOut: string | null): string {
    const dir = fs.mkdtempSync(path.join(root, 'gate-'))
    const stat = path.join(dir, 'stat')
    const socat = path.join(dir, 'socat')
    fs.writeFileSync(stat, statOut === null ? '#!/bin/sh\nexit 1\n' : `#!/bin/sh\necho ${statOut}\n`, { mode: 0o755 })
    fs.writeFileSync(socat, '#!/bin/sh\necho proxied\n', { mode: 0o755 })
    const tools = { mount: '', ip: '', socat, setpriv: '', dockerd: '', runc: '', stat }
    fs.writeFileSync(path.join(dir, 'gate'), pullGate(tools, '/home/agent'), { mode: 0o755 })
    return spawnSync(path.join(dir, 'gate'), { encoding: 'utf8' }).stdout
  }

  it('passes a pull to the proxy while the disk has room, and refuses it under the floor or unread', () => {
    expect(gate('50 100')).toBe('proxied\n')
    expect(gate('5 100')).toContain('HTTP/1.1 507 Seti paused pulls')
    expect(gate(null)).toContain('HTTP/1.1 507 Seti paused pulls')
  })
})
