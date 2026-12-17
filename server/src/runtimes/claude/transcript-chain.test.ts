import { describe, expect, it } from 'vitest'
import { exportChain, importChain } from './transcript-chain.js'
import { keptEntry, strictEntry, type TranscriptEntry } from './transcript-entries.js'

const AT = '2026-12-01T09:00:00.000Z'
const user = (uuid: string, parentUuid: string | null, extra: Record<string, unknown> = {}) => ({
  type: 'user',
  uuid,
  parentUuid,
  timestamp: AT,
  message: { role: 'user', content: `hello ${uuid}` },
  ...extra,
})
const dropped = (uuid: string, parentUuid: string | null) => ({ type: 'progress', uuid, parentUuid, data: {} })

const exported = (lines: readonly unknown[]) => {
  const chain = exportChain()
  return lines.flatMap((line) => chain.add(line) ?? [])
}

describe('the chain of an exported transcript', () => {
  it('hands children of dropped lines the nearest kept line above, in linear time', () => {
    const lines: unknown[] = [user('root', null)]
    const depth = 200_000
    for (let i = 0; i < depth; i++) {
      lines.push(dropped(`d${String(i)}`, i === 0 ? 'root' : `d${String(i - 1)}`))
    }
    for (let i = 0; i < 50_000; i++) {
      lines.push(user(`k${String(i)}`, `d${String(depth - 1)}`))
    }
    const started = performance.now()
    const kept = exported(lines)
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(kept).toHaveLength(50_001)
    expect(kept.slice(1).every((entry) => entry.parentUuid === 'root')).toBe(true)
  })

  it('breaks cycles and forward links, and keeps the first line of a repeated uuid', () => {
    const kept = exported([
      dropped('a', 'b'),
      dropped('b', 'a'),
      user('u1', 'a'),
      user('u2', 'later'),
      user('u1', 'u2', { message: { role: 'user', content: 'second copy' } }),
      dropped('u2', 'u1'),
      user('later', 'u2'),
    ])
    expect(kept.map((entry) => [entry.uuid, entry.parentUuid])).toEqual([
      ['u1', null],
      ['u2', null],
      ['later', 'u2'],
    ])
  })
})

describe('the lines an agent file carries', () => {
  const memory = { type: 'attachment', uuid: 'm', parentUuid: null, timestamp: AT }

  it('keeps only the keys resume reads, and drops hooks, memory and machine detail', () => {
    const line = user('u', null, {
      cwd: '/home/someone/work',
      sessionId: 'x',
      gitBranch: 'main',
      permissionMode: 'bypassPermissions',
      toolUseResult: { stdout: 'file contents' },
      entrypoint: 'cli',
    })
    expect(keptEntry(line)).toEqual(user('u', null))
    expect(keptEntry({ ...memory, attachment: { type: 'nested_memory', content: 'CLAUDE.md text' } })).toBeNull()
    expect(
      keptEntry({ type: 'progress', uuid: 'p', parentUuid: null, data: { type: 'hook_progress', command: 'x' } }),
    ).toBeNull()
    expect(
      keptEntry({ ...memory, type: 'system', subtype: 'stop_hook_summary', hookInfos: [{ command: 'x' }] }),
    ).toBeNull()
    const queued = { ...memory, attachment: { type: 'queued_command', prompt: 'also do this', extra: 'x' } }
    expect(keptEntry(queued)).toEqual({ ...memory, attachment: { type: 'queued_command', prompt: 'also do this' } })
    expect(keptEntry(user('u', null, { timestamp: 'yesterday' }))).toBeNull()
  })

  it('refuses on import every key an export would drop', () => {
    expect(strictEntry(user('u', null)).entry).toEqual(user('u', null))
    for (const extra of [
      { toolUseResult: {} },
      { gitBranch: 'main' },
      { hookInfos: [] },
      { timestamp: '2999-01-01T00:00:00Z' },
    ]) {
      expect(strictEntry(user('u', null, extra)).refusal).not.toBeNull()
    }
    expect(strictEntry({ ...memory, attachment: { type: 'nested_memory', content: 'x' } }).refusal).not.toBeNull()
  })

  it('refuses on import a repeated uuid, a forward parent and a cycle', () => {
    const check = (lines: TranscriptEntry[]) => {
      const chain = importChain()
      return lines.map((line) => chain.refusal(line))
    }
    const line = (uuid: string, parent: string | null) => user(uuid, parent) as TranscriptEntry
    expect(check([line('a', null), line('b', 'a')])).toEqual([null, null])
    expect(check([line('a', null), line('a', null)])[1]).toBe('repeats a uuid')
    expect(check([line('a', 'b'), line('b', 'a')])[0]).toBe('names a parent that is not an earlier line')
  })
})
