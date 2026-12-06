import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { blockLine } from './loop-watch.js'

const SERVER = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const MODULE = fileURLToPath(new URL('./loop-watch.ts', import.meta.url))

describe('the loop watch', () => {
  it('names where the main thread is when a synchronous job blocks the event loop', () => {
    const script = [
      `const { startLoopWatch } = await import(${JSON.stringify(MODULE)})`,
      'const shared = new Int32Array(new SharedArrayBuffer(12))',
      "startLoopWatch({ blockedMs: 1000, repeatMs: 60_000, execArgv: ['--import', 'tsx'], shared })",
      'const alive = setInterval(() => undefined, 60_000)',
      'await Atomics.waitAsync(shared, 1, 0).value',
      'clearInterval(alive)',
      'function hoardRows() { let rows = []; while (Atomics.load(shared, 2) === 0) { rows.push({ n: rows.length }); if (rows.length > 100_000) rows = [] } return rows.length }',
      'hoardRows()',
      'process.exit(0)',
    ].join('\n')
    const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: SERVER,
      encoding: 'utf8',
      timeout: 60_000,
    })
    expect(run.status, run.stderr.slice(0, 400)).toBe(0)
    expect(run.stderr).toMatch(/heap: the event loop has been blocked \d+ s at hoardRows \(/)
  }, 90_000)

  it('writes one line with the frames, innermost first, and the resident memory', () => {
    const frames = [
      { name: 'parseRows', url: 'file:///opt/seti/server/src/store/rows.ts', line: 12 },
      { name: '', url: 'node:internal/timers', line: 3 },
    ]
    expect(blockLine(14, frames, 3 * 1024 ** 3)).toBe(
      'heap: the event loop has been blocked 14 s at parseRows (src/store/rows.ts:12) < (anonymous) ' +
        '(node:internal/timers:3); 3.0 GB resident\n',
    )
    expect(blockLine(10, [], 0)).toBe(
      'heap: the event loop has been blocked 10 s at an unknown place; 0.0 GB resident\n',
    )
  })
})
