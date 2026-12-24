import type { HomeSource, HomeSummary, SubtaskBrief, TaskListEntry } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { buildGraph, DEFAULT_FILTERS, sourceOf } from './graph-model'

const subtask = (id: string, parent: string | null): SubtaskBrief => ({
  tool_use_id: id,
  tool_use_ids: [id],
  parent_tool_use_id: parent,
  message_id: 1,
  sdk_task_id: null,
  description: `look at ${id}`,
  subagent_type: 'Explore',
  background: false,
  status: 'running',
  progress: null,
  usage: null,
  started_at: '2026-10-01T00:00:00.000Z',
  ended_at: null,
  summary: null,
  pr_urls: [],
})

const task = (id: string, extra: Partial<TaskListEntry> = {}) =>
  ({
    id,
    title: `Agent ${id}`,
    color: null,
    status: 'idle',
    asking: false,
    blocked: null,
    delegated_by: null,
    pr_urls: [],
    repos: [{ id: 'r1', slug: 'acme/web', dir: '/srv/web', worktree: false }],
    running_subtasks: [],
    subtask_counts: { running: 0, completed: 0, failed: 0, stopped: 0, unknown: 0 },
    pr_states: { by_url: {}, any_merged: false },
    ...extra,
  }) as unknown as TaskListEntry

const tally = { merged_7d: 0, merged_30d: 0, cost_7d_usd: 0, run_ms_7d: 0, run_ms_30d: 0, turns_7d: 0 }

const summary: HomeSummary = {
  zone: 'UTC',
  totals: { ...tally, turns_30d: 0, cost_30d_usd: 0 },
  streak_days: 0,
  days: [],
  agents: [
    { task_id: 'a', ...tally, turns_30d: 40, cost_30d_usd: 1 },
    { task_id: 'b', ...tally, turns_30d: 10, cost_30d_usd: 9 },
  ],
  recent: [],
  live: [
    { task_id: 'b', tool: 'Bash', subagent: 's2', since: '' },
    { task_id: 'b', tool: 'mcp__linear__search', subagent: null, since: '' },
  ],
  sources: [],
}

const source = (id: string, wakes: HomeSource['wakes'], extra: Partial<HomeSource> = {}): HomeSource => ({
  id,
  kind: 'webhook',
  service: null,
  name: `Source ${id}`,
  title: null,
  channel_id: null,
  wakes,
  last_fired_at: null,
  fired_24h: 0,
  ...extra,
})

const woken: HomeSummary = {
  ...summary,
  sources: [
    source('channel:builds', [
      { task_id: 'a', live: true },
      { task_id: 'b', live: false },
    ]),
    source('thread:7', [{ task_id: 'b', live: false }], { kind: 'thread', service: 'slack', name: '#ops thread' }),
    source('desk:gone', [{ task_id: 'gone', live: true }], { kind: 'desk' }),
  ],
}

const b = task('b', { running_subtasks: [subtask('s1', null), subtask('s2', 's1'), subtask('s3', 'gone')] })

describe('buildGraph', () => {
  it('links agents to shared repos, nested subagents and live calls', () => {
    const graph = buildGraph({ tasks: [task('a'), b], archived: [], summary, filters: DEFAULT_FILTERS })
    const edges = graph.edges.map((edge) => `${edge.source}>${edge.target}${edge.live ? ' live' : ''}`)
    expect(graph.nodes.filter((node) => node.kind === 'repo')).toHaveLength(1)
    expect(edges).toEqual(
      expect.arrayContaining([
        'agent:a>repo:r1',
        'agent:b>repo:r1',
        'agent:b>sub:b:s1 live',
        'sub:b:s1>sub:b:s2 live',
        'agent:b>sub:b:s3 live',
        'sub:b:s2>tool:sub:b:s2:Bash live',
        'agent:b>tool:agent:b:mcp__linear__search live',
      ]),
    )
  })

  it('draws no MCP server for a call that runs now', () => {
    const graph = buildGraph({ tasks: [task('a'), b], archived: [], summary, filters: DEFAULT_FILTERS })
    expect(graph.nodes.map((node) => node.kind as string)).not.toContain('mcp')
    expect(graph.edges.map((edge) => edge.kind as string)).not.toContain('mcp')
    expect(graph.nodes.some((node) => node.id.startsWith('mcp:'))).toBe(false)
    expect(graph.edges.filter((edge) => edge.source === 'agent:a').map((edge) => edge.target)).toEqual(['repo:r1'])
    expect(graph.nodes.find((node) => node.id === 'tool:agent:b:mcp__linear__search')?.label).toBe('search')
  })

  it('sizes agents by turns or by cost, and hides what the filters turn off', () => {
    const turns = buildGraph({ tasks: [task('a'), b], archived: [], summary, filters: DEFAULT_FILTERS })
    const cost = buildGraph({
      tasks: [task('a'), b],
      archived: [],
      summary,
      filters: { ...DEFAULT_FILTERS, cost: true, repos: false, tools: false, subagents: false },
    })
    const radius = (graph: typeof turns, id: string) => graph.nodes.find((node) => node.id === id)?.radius ?? 0
    expect(radius(turns, 'agent:a')).toBeGreaterThan(radius(turns, 'agent:b'))
    expect(radius(cost, 'agent:b')).toBeGreaterThan(radius(cost, 'agent:a'))
    expect(cost.nodes.map((node) => node.kind)).toEqual(['agent', 'agent'])
    expect(cost.edges).toEqual([])
  })
  it('links an agent to the helpers it started, live while one runs', () => {
    const helpers = [
      task('lead'),
      task('busy', { delegated_by: 'lead', status: 'running' }),
      task('done', { delegated_by: 'lead' }),
      task('orphan', { delegated_by: 'archived' }),
    ]
    const graph = buildGraph({ tasks: helpers, archived: [], summary: null, filters: DEFAULT_FILTERS })
    const edges = graph.edges.filter((edge) => edge.kind === 'delegate')
    expect(edges.map((edge) => `${edge.source}>${edge.target}${edge.live ? ' live' : ''}`)).toEqual([
      'agent:lead>agent:busy live',
      'agent:lead>agent:done',
    ])
  })

  it('draws what wakes each shown agent, live where it just fired, and leaves out the rest', () => {
    const graph = buildGraph({ tasks: [task('a'), b], archived: [], summary: woken, filters: DEFAULT_FILTERS })
    const sources = graph.nodes.filter((node) => node.kind === 'source')
    expect(sources.map((node) => [node.id, node.label])).toEqual([
      ['source:channel:builds', 'Source channel:builds'],
      ['source:thread:7', '#ops thread'],
    ])
    const edges = graph.edges.filter((edge) => edge.kind === 'source')
    expect(edges.map((edge) => `${edge.source}>${edge.target}${edge.live ? ' live' : ''}`)).toEqual([
      'source:channel:builds>agent:a live',
      'source:channel:builds>agent:b',
      'source:thread:7>agent:b',
    ])
    expect(sources[1] === undefined ? undefined : sourceOf(sources[1], woken)?.service).toBe('slack')
  })

  it('labels a named thread by its title, and two threads of one subject stay two nodes', () => {
    const named = { kind: 'thread' as const, service: 'gmail', name: 'Gmail thread', title: 'Quarterly plan' }
    const twice: HomeSummary = {
      ...summary,
      sources: [
        source('thread:8', [{ task_id: 'a', live: false }], named),
        source('thread:9', [{ task_id: 'b', live: false }], named),
      ],
    }
    const graph = buildGraph({ tasks: [task('a'), b], archived: [], summary: twice, filters: DEFAULT_FILTERS })
    const sources = graph.nodes.filter((node) => node.kind === 'source')
    expect(sources.map((node) => [node.id, node.label])).toEqual([
      ['source:thread:8', 'Quarterly plan'],
      ['source:thread:9', 'Quarterly plan'],
    ])
  })

  it('hides the sources when their filter is off', () => {
    const graph = buildGraph({
      tasks: [task('a'), b],
      archived: [],
      summary: woken,
      filters: { ...DEFAULT_FILTERS, sources: false },
    })
    expect(graph.nodes.some((node) => node.kind === 'source')).toBe(false)
    expect(graph.edges.some((edge) => edge.kind === 'source')).toBe(false)
  })
})
