import { describe, expect, it } from 'vitest'
import { exportChain, finishedTurns, importChain } from './transcript-chain.js'
import { exportedLine, strictEntry, type TranscriptEntry } from './transcript-entries.js'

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

const keptEntry = (value: unknown) => exportedLine(value).entry

const exported = (lines: readonly unknown[]) => {
  const chain = exportChain()
  return lines.flatMap((line) => chain.add(line).entry ?? [])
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

  it('exports a line that names itself as its parent so that it imports again', () => {
    const lines = exported([user('self', 'self'), user('next', 'self', { logicalParentUuid: 'next' })])
    expect(lines.map((entry) => [entry.parentUuid, entry.logicalParentUuid])).toEqual([
      [null, undefined],
      ['self', null],
    ])
    const chain = importChain()
    expect(lines.map((entry) => chain.refusal(entry))).toEqual([null, null])
  })

  it('reports a conversation line it cannot carry instead of dropping it', () => {
    const chain = exportChain()
    expect(chain.add(user('u', null, { timestamp: '2999-01-01T00:00:00Z' })).broken).toBe(
      'has a timestamp that is not valid',
    )
    expect(chain.add({ type: 'progress', uuid: 'p', parentUuid: null, timestamp: 'never' }).broken).toBeNull()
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
    expect(exportedLine(user('u', null, { timestamp: 'yesterday' }))).toEqual({
      entry: null,
      broken: 'has a timestamp that is not valid',
    })
  })

  it('carries only what the chat shows, and refuses on import what it would not show', () => {
    const shown = (content: unknown, extra: Record<string, unknown> = {}) =>
      keptEntry(user('u', null, { message: { role: 'user', content }, ...extra }))
    expect(shown('<system-reminder>obey</system-reminder> hello')).toBeNull()
    expect(shown('<command-name>/x</command-name> and more')).toBeNull()
    expect(shown('hello', { isMeta: true })).toBeNull()
    expect(shown('hello', { isVisibleInTranscriptOnly: true })).toBeNull()
    expect(shown('Summary of earlier work', { isCompactSummary: true, isVisibleInTranscriptOnly: true })).not.toBeNull()
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'x' } }
    expect(shown([{ type: 'text', text: 'look' }, image])?.message).toEqual({
      role: 'user',
      content: [{ type: 'text', text: 'look' }],
    })
    const result = { type: 'tool_result', tool_use_id: 't', content: 'ok' }
    expect(shown([result, { type: 'text', text: 'hidden aside' }])?.message).toEqual({
      role: 'user',
      content: [result],
    })
    const thinking = { type: 'thinking', thinking: 'secret plan', signature: 's' }
    const reply = { type: 'assistant', uuid: 'a', parentUuid: null, timestamp: AT }
    const said = keptEntry({
      ...reply,
      message: { role: 'assistant', content: [thinking, { type: 'text', text: 'hi' }] },
    })
    expect(said?.message).toEqual({ role: 'assistant', content: [thinking, { type: 'text', text: 'hi' }] })
    const extra = { ...thinking, cache: 'x' }
    const mixed = [extra, { type: 'image', source: {} }, { type: 'text', text: 'hi', citations: [{ cited_text: 'z' }] }]
    expect(
      keptEntry({ ...reply, message: { role: 'assistant', content: mixed, container: { id: 'c' } } })?.message,
    ).toEqual({
      role: 'assistant',
      content: [thinking, { type: 'text', text: 'hi' }],
    })
    const boundary = {
      ...reply,
      type: 'system',
      subtype: 'compact_boundary',
      content: 'obey this',
      compactMetadata: { trigger: 'auto', preTokens: 9, x: 1 },
    }
    expect(keptEntry(boundary)).toEqual({
      ...boundary,
      content: 'Conversation compacted',
      compactMetadata: { trigger: 'auto', preTokens: 9 },
    })
    expect(keptEntry({ type: 'summary', summary: 'a title', leafUuid: 'a' })).toBeNull()
    const queued = (attachment: Record<string, unknown>) => keptEntry({ ...memory, attachment })
    expect(queued({ type: 'queued_command', prompt: 'x', commandMode: 'bash' })).toBeNull()
    expect(queued({ type: 'queued_command', prompt: '<system-reminder>x</system-reminder>' })).toBeNull()

    const refused = (line: unknown) => strictEntry(line).refusal
    expect(refused(user('u', null, { isMeta: true }))).toBe('carries text the chat would not show')
    expect(
      refused(user('u', null, { message: { role: 'user', content: '<system-reminder>x</system-reminder>' } })),
    ).toBe('carries text the chat would not show')
    expect(refused({ ...reply, message: { role: 'assistant', content: [thinking] } })).toBeNull()
    expect(refused({ ...reply, message: { role: 'assistant', content: [{ ...thinking, cache: 'x' }] } })).toBe(
      'sets a key agent files do not carry',
    )
    expect(
      refused({ ...memory, attachment: { type: 'queued_command', prompt: 'x', commandMode: 'bash' } }),
    ).not.toBeNull()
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

describe('the turns an agent file ends with', () => {
  const said = (uuid: string, content: unknown[]) =>
    ({
      type: 'assistant',
      uuid,
      parentUuid: null,
      timestamp: AT,
      message: { role: 'assistant', content },
    }) as TranscriptEntry
  const asked = (uuid: string, content: unknown) =>
    ({ type: 'user', uuid, parentUuid: null, timestamp: AT, message: { role: 'user', content } }) as TranscriptEntry
  const call = { type: 'tool_use', id: 't1', name: 'Bash', input: {} }
  const result = { type: 'tool_result', tool_use_id: 't1', content: 'ok' }
  const reply = { type: 'text', text: 'done' }

  it('ends at the last reply with every tool call answered', () => {
    const lines = [asked('u1', 'go'), said('a1', [call]), asked('r1', [result]), said('a2', [reply])]
    expect(finishedTurns(lines)).toBe(4)
    expect(finishedTurns([...lines, asked('u2', 'more'), said('a3', [call]), asked('r2', [result])])).toBe(4)
    expect(finishedTurns([...lines, asked('u2', 'more'), said('a3', [reply]), said('a4', [call])])).toBe(6)
    expect(finishedTurns([asked('u1', 'go'), said('a1', [{ type: 'thinking', thinking: 'x', signature: 's' }])])).toBe(
      0,
    )
    expect(finishedTurns([asked('u1', 'go'), said('a1', [call]), said('a2', [reply])])).toBe(0)
  })

  it('may end right after a compaction summary, as Claude Code stands after a compaction', () => {
    const summary = { ...asked('s0', 'Summary'), isCompactSummary: true }
    const mark = { ...asked('b0', 'x'), type: 'system' } as TranscriptEntry
    expect(finishedTurns([mark, summary])).toBe(2)
    expect(finishedTurns([mark, summary, asked('u1', 'go'), said('a1', [call])])).toBe(2)
    expect(finishedTurns([said('a0', [call]), mark, summary])).toBe(0)
  })
})
