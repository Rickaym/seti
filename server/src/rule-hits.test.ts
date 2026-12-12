import { describe, expect, it, vi } from 'vitest'
import { countComparedHit, countRefHit } from './rule-hits.js'
import { auditEvents } from './store/audit.js'
import { permissionRules } from './store/permissions.js'

const count = (rule: string, result: string) => ({
  kind: 'shell',
  tool: 'Bash',
  mode: 'auto',
  sandboxed: true,
  slow: false,
  verdict: 'allow',
  step: 'allow-rule',
  rule,
  runtime: 'allow',
  result,
})

const stored = async (id: number) => (await permissionRules.list(null)).find((rule) => rule.id === id)

describe('rule hits', () => {
  it('counts a stored rule the evaluator names, with when it last matched, and audits nothing', async () => {
    const { rule } = await permissionRules.add(null, 'allow', 'Bash(pnpm hits-one)')
    expect(rule).toMatchObject({ hits: 0, last_hit_at: null, hits_since: null })
    await auditEvents.settled()
    const before = (await auditEvents.page({ limit: 1 })).events[0]?.id

    countRefHit(`rule:${String(rule.id)}`)
    countRefHit(`rule:${String(rule.id)}`)
    countRefHit('builtin:allow:Read')
    countRefHit(null)
    await vi.waitFor(async () => {
      expect((await stored(rule.id))?.hits).toBe(2)
    })
    expect((await stored(rule.id))?.last_hit_at).not.toBeNull()
    await auditEvents.settled()
    expect((await auditEvents.page({ limit: 1 })).events[0]?.id).toBe(before)
  })

  it('counts a shadow comparison only when the runtime did what the rule said', async () => {
    const { rule } = await permissionRules.add(null, 'allow', 'Bash(pnpm hits-two)')
    countComparedHit(count(`rule:${String(rule.id)}`, 'looser'))
    countComparedHit(null)
    countComparedHit(count(`rule:${String(rule.id)}`, 'agree'))
    await vi.waitFor(async () => {
      expect((await stored(rule.id))?.hits).toBe(1)
    })
  })
})
