import type { FrictionFields } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import type { FrictionDayRow } from '../store/friction.js'
import { ruleCandidates } from './rules.js'

const approved = (tool: string, prefix: string | null, count: number, outcome = 'approved'): FrictionDayRow => {
  const fields = { ...(prefix === null ? {} : { prefix }), outcome } as FrictionFields
  return {
    task_id: 't',
    day: '2026-12-14',
    sig: `${tool} ${prefix ?? ''} ${outcome}`,
    kind: 'permission',
    tool,
    fields,
    count,
    calls: 0,
    seconds: 60 * count,
    first_at: '2026-12-14T10:00:00.000Z',
    last_at: '2026-12-14T11:00:00.000Z',
    refs: [{ id: count, at: '2026-12-14T10:00:00.000Z' }],
  }
}

const found = (rows: FrictionDayRow[]) =>
  ruleCandidates(rows).map((one) => [one.tool, one.fields.prefix ?? null, one.count])

describe('rule candidates', () => {
  it('takes the narrowest command words that come back, and a shorter one only for the rest', () => {
    expect(found([approved('Bash', 'gh pr merge', 3), approved('Bash', 'gh pr view', 1)])).toEqual([
      ['Bash', 'gh pr merge', 3],
    ])
    expect(
      found([
        approved('Bash', 'gh pr merge', 3),
        approved('Bash', 'gh pr view', 2),
        approved('Bash', 'gh pr checks', 1),
      ]),
    ).toEqual([
      ['Bash', 'gh pr merge', 3],
      ['Bash', 'gh pr', 3],
    ])
    expect(found([approved('Bash', 'gh pr view', 2), approved('Bash', 'gh run view', 2)])).toEqual([])
  })

  it('never proposes a program that deletes or reaches out, nor a program with commands alone', () => {
    expect(
      found([
        approved('Bash', 'rm', 4),
        approved('Bash', 'sudo', 3),
        approved('Bash', 'curl', 3),
        approved('Bash', 'git', 4),
        approved('Bash', 'make', 3),
      ]),
    ).toEqual([['Bash', 'make', 3]])
  })

  it('names an MCP tool whole, never a shell with no words, and leaves denials out', () => {
    expect(
      found([
        approved('mcp__linear__save_issue', null, 4),
        approved('Bash', null, 5),
        approved('Bash', 'rm', 4, 'denied'),
      ]),
    ).toEqual([['mcp__linear__save_issue', null, 4]])
  })
})
