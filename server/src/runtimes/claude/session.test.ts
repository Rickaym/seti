import type { Query } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it } from 'vitest'
import { claudeSession } from './session.js'

/** A query with only the controls a test names; claudeSession reads nothing else up front. */
const queryWith = (controls: Record<string, unknown>) =>
  Object.assign(
    { close: () => undefined, [Symbol.asyncIterator]: () => [][Symbol.iterator]() },
    controls,
  ) as unknown as Query

class BusyError extends Error {
  readonly errorCode = 'reload_plugins_busy'
}

describe('the Claude session controls for tools', () => {
  it('loads plugin folders between turns, refusing while Claude Code reports itself busy', async () => {
    const asked: unknown[] = []
    const session = claudeSession(
      queryWith({
        reloadPlugins: async (options: unknown) => {
          asked.push(options)
          return Promise.resolve({})
        },
      }),
      false,
    )
    expect(await session.addPlugins?.(['/plugins/lint'])).toBe('applied')
    expect(asked).toEqual([{ addPlugins: [{ type: 'local', path: '/plugins/lint' }], refuseIfBusy: true }])

    const busy = claudeSession(queryWith({ reloadPlugins: async () => Promise.reject(new BusyError('busy')) }), false)
    expect(await busy.addPlugins?.(['/plugins/lint'])).toBe('busy')
    const broken = claudeSession(queryWith({ reloadPlugins: async () => Promise.reject(new Error('bad path')) }), false)
    await expect(broken.addPlugins?.(['/plugins/lint'])).rejects.toThrow('bad path')
  })

  it('offers no live plugin load on an SDK without the control', () => {
    expect(claudeSession(queryWith({}), false).addPlugins).toBeUndefined()
  })

  it('lists the tool names of a connected server with its status, never its config', async () => {
    const session = claudeSession(
      queryWith({
        mcpServerStatus: async () =>
          Promise.resolve([
            {
              name: 'tracker',
              status: 'connected',
              config: { type: 'http', url: 'https://tracker.test/mcp', headers: { authorization: 'x' } },
              tools: [{ name: 'list_issues' }],
            },
          ]),
      }),
      false,
    )
    expect(await session.toolServers?.()).toEqual([
      { name: 'tracker', status: 'connected', transport: 'http', tools: ['list_issues'] },
    ])
  })
})
