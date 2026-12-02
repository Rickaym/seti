import { describe, expect, it } from 'vitest'
import type { RunbookEntry } from './runbook-entries.js'
import { matchScore, rankEntries } from './runbook-rank.js'

const entry = (id: string, title: string, command: string, tags: string[] = []): RunbookEntry => ({
  id,
  title,
  command,
  tags,
  secret: false,
  masked: null,
  updatedAt: '2026-12-01',
})

const PODS = entry('pods', 'Pods in a namespace', 'oc get pods -n <namespace>', ['shop'])
const LOGS = entry('logs', 'Follow logs', 'oc logs -f deploy/web -n shop', ['debug'])
const NODES = { ...entry('nodes', '', 'kubectl get nodes -o wide'), updatedAt: '2026-12-02' }
const ALL = [PODS, LOGS, NODES]
const ids = (entries: RunbookEntry[]) => entries.map((found) => found.id)
const NOW = Date.parse('2026-12-02T12:00:00Z')

describe('rankEntries', () => {
  it('puts the best match first: a title word over a command word over a loose match', () => {
    expect(ids(rankEntries(ALL, 'logs', {}, NOW))).toEqual(['logs'])
    expect(ids(rankEntries(ALL, 'get', {}, NOW))).toEqual(['nodes', 'pods'])
    expect(ids(rankEntries(ALL, 'pods', {}, NOW))[0]).toBe('pods')
  })

  it('needs every word to match somewhere, in the title, the command or a tag', () => {
    expect(ids(rankEntries(ALL, 'oc shop', {}, NOW))).toEqual(['pods', 'logs'])
    expect(ids(rankEntries(ALL, 'debug web', {}, NOW))).toEqual(['logs'])
    expect(rankEntries(ALL, 'helm', {}, NOW)).toEqual([])
  })

  it('matches letters in order within a short stretch, as fuzzy finders do', () => {
    expect(matchScore(NODES, 'kctl')).toBeGreaterThan(0)
    expect(matchScore(NODES, 'kwide')).toBe(0)
  })

  it('lists recent pastes, then the most used, then the newest when the query is empty', () => {
    const uses = {
      pods: { count: 9, at: NOW - 3 * 24 * 3600 * 1000 },
      logs: { count: 1, at: NOW - 60 * 1000 },
    }
    expect(ids(rankEntries(ALL, '  ', uses, NOW))).toEqual(['logs', 'pods', 'nodes'])
    expect(ids(rankEntries(ALL, '', {}, NOW))).toEqual(['nodes', 'pods', 'logs'])
  })

  it('breaks a tie between equal matches by use', () => {
    const twins = [entry('a', '', 'oc whoami'), entry('b', '', 'oc whoami --show-server')]
    expect(ids(rankEntries(twins, 'whoami', { b: { count: 2, at: 0 } }, NOW))).toEqual(['b', 'a'])
  })
})
