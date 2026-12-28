import type { HookInput } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tasks } from './db.js'
import { nodeLink } from './node-link.js'
import { sessionHost } from './runtime-host.js'
import './session-ingest.js'

const TASK = 'plans-task'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('what a call Claude Code asks about says of plan mode', () => {
  it.each([
    ['plan', { plans: true }],
    ['default', { plans: false }],
    [undefined, {}],
    ['no hook', {}],
  ])('with permission mode %s', async (mode, said) => {
    await tasks.insert({ id: TASK, title: 'Plans', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    const task = await tasks.get(TASK)
    if (task === undefined) {
      throw new Error('task missing')
    }
    const { signal } = new AbortController()
    const host = await sessionHost(task, false, signal)
    const input = {
      session_id: 's',
      transcript_path: '',
      cwd: '/tmp',
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: {},
      tool_use_id: 'toolu_1',
      ...(mode === undefined ? {} : { permission_mode: mode }),
    } satisfies HookInput
    const every = (host.hooks.PreToolUse ?? []).filter((matcher) => matcher.matcher === undefined)
    for (const hook of mode === 'no hook' ? [] : every.flatMap((matcher) => matcher.hooks)) {
      await hook(input, 'toolu_1', { signal })
    }
    const ask = vi.spyOn(nodeLink, 'ask').mockResolvedValue({ result: { behavior: 'allow' } })
    await host.decide('Edit', {}, { signal, toolUseID: 'toolu_1', requestId: 'r' })
    const asked = ask.mock.calls.find(([, kind]) => kind === 'permission.ask')?.[2]
    expect(asked).toMatchObject({ tool: 'Edit' })
    expect(
      asked === undefined ? {} : Object.fromEntries(Object.entries(asked).filter(([key]) => key === 'plans')),
    ).toEqual(said)
    await tasks.remove(TASK)
  })
})
