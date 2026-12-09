import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { admitStart, clearStop, dfBytes, diskRoom, stoppedFor, underFloor, watchBudget } from './budget.js'
import { pullGate } from './scripts.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-budget-'))
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const GB = 1024 ** 3
const BLOCK = 4096

/** Makes every disk read as `total` bytes with `free` of them free. */
const disk = (total: number, free: number) =>
  vi
    .spyOn(fs, 'statfsSync')
    .mockReturnValue(Object.assign(fs.statfsSync(root), { bsize: BLOCK, blocks: total / BLOCK, bavail: free / BLOCK }))

describe("an engine's storage", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  it('adds the sizes docker system df prints', () => {
    expect(dfBytes('1.5GB\n200MB\n0B\n12.3kB (100%)\n')).toBe(1.5e9 + 2e8 + 12300)
  })

  it('counts a disk whose free space cannot be read as under the floor', () => {
    expect(diskRoom(path.join(root, 'missing'))).toBeNull()
    expect(underFloor(path.join(root, 'missing'))?.why).toBe(
      'Seti cannot read the free space of the disk that holds its storage',
    )
  })

  it("holds a small disk to the engine's cap and 10 GB, whatever its share", () => {
    disk(40 * GB, 31 * GB)
    expect(underFloor(root)).toBeNull()
    disk(40 * GB, 29 * GB)
    expect(underFloor(root)?.why).toBe('The disk that holds its storage has under 30 GB free')
  })

  it("holds a large disk to Seti's own failure level of 5 percent free", () => {
    disk(1000 * GB, 76 * GB)
    expect(underFloor(root)).toBeNull()
    disk(1000 * GB, 40 * GB)
    expect(underFloor(root)?.why).toBe('The disk that holds its storage has under 50 GB free')
  })

  it('keeps an engine stopped for a full disk until the disk has room, and says why', () => {
    const dir = path.join(root, 'floor')
    fs.mkdirSync(dir)
    disk(1000 * GB, 40 * GB)
    expect(() => {
      admitStart(dir)
    }).toThrow('The disk that holds its storage has under 50 GB free. It starts again at its next turn')
    expect(stoppedFor(dir)?.kind).toBe('floor')
    disk(1000 * GB, 76 * GB)
    admitStart(dir)
    expect(stoppedFor(dir)).toBeNull()
  })

  it('stops a running engine when the disk fills, and lets the next one start once it has room', () => {
    vi.useFakeTimers()
    const dir = path.join(root, 'refill')
    const log = path.join(root, 'refill.log')
    fs.mkdirSync(dir)
    const stopped = vi.fn()
    disk(1000 * GB, 76 * GB)
    const unwatch = watchBudget({ dir, socket: path.join(dir, 'docker.sock'), log }, stopped)
    disk(1000 * GB, 40 * GB)
    vi.advanceTimersByTime(15_000)
    unwatch()
    vi.useRealTimers()
    expect(stopped).toHaveBeenCalledWith(expect.objectContaining({ kind: 'floor' }))
    expect(stoppedFor(dir)?.kind).toBe('floor')
    disk(1000 * GB, 60 * GB)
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
    const blocks = (gb: number) => String((gb * GB) / BLOCK)
    expect(gate(`${blocks(31)} ${blocks(40)} ${String(BLOCK)}`)).toBe('proxied\n')
    expect(gate(`${blocks(29)} ${blocks(40)} ${String(BLOCK)}`)).toContain('under 30 GB free')
    expect(gate(`${blocks(76)} ${blocks(1000)} ${String(BLOCK)}`)).toBe('proxied\n')
    expect(gate(`${blocks(40)} ${blocks(1000)} ${String(BLOCK)}`)).toContain(
      'HTTP/1.1 507 Seti paused pulls: the disk that holds its storage has under 50 GB free',
    )
    expect(gate(null)).toContain('HTTP/1.1 507 Seti paused pulls: the free space of the disk')
  })
})
