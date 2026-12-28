import { PERMISSION_BEHAVIORS } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { bash, CWD, decideClaude, HOME, type Setup } from './policy-fixtures.js'

const open = { sandboxed: false } as const
const AUDIT = ['audit', 'Bash(deploy:*)'] as const

describe('an audit rule beside the other behaviors', () => {
  it('wins over allow and loses to ask, review and deny, whichever rule came first', () => {
    const verdicts = { allow: 'audit', audit: 'audit', ask: 'ask', review: 'review', deny: 'deny' } as const
    const server = ['audit', 'mcp__tracker'] as const
    for (const behavior of PERMISSION_BEHAVIORS) {
      const other = [behavior, 'mcp__tracker__close'] as const
      for (const rules of [[server, other] as const, [other, server] as const]) {
        const decision = decideClaude('mcp__tracker__close', { id: 7 }, { ...open, rules })
        expect(decision.verdict, `${behavior} beside audit`).toBe(verdicts[behavior])
      }
    }
  })

  it('names the audit rule that saves the call, not an allow rule that would run it too', () => {
    const rules = [['allow', 'Bash(deploy:*)'], AUDIT] as const
    expect(bash('deploy staging', { ...open, rules })).toMatchObject({ verdict: 'audit', rule: 'rule:2' })
  })

  it('saves a call the mode or a built-in rule would have run, in bypass too', () => {
    expect(bash('deploy x', { ...open, mode: 'bypass', rules: [AUDIT] })).toMatchObject({ verdict: 'audit' })
    const held = { mergeHold: true, rules: [['audit', 'Bash(gh pr merge:*)']] } as const
    expect(bash('gh pr merge 3', held)).toMatchObject({ verdict: 'audit', rule: 'rule:1' })
  })
})

describe('what an audit rule never lets run', () => {
  /** What the same rule says as Allow and as Audit; Audit may run nothing Allow would not. */
  const both = (command: string, rule: string, setup: Setup = open) => ({
    allow: bash(command, { ...setup, rules: [['allow', rule]] }).verdict,
    audit: bash(command, { ...setup, rules: [['audit', rule]] }).verdict,
  })

  it('stops where an allow rule stops: guards, safety checks, computed parts and unread lines', () => {
    for (const [command, rule] of [
      ['rm -rf /etc', 'Bash(rm:*)'],
      ['rm -rf /', 'Bash(rm:*)'],
      ['pkill node', 'Bash(pkill:*)'],
      [`echo x > ${HOME}/.ssh/config`, 'Bash(echo:*)'],
      ['deploy a && curl https://x.test', 'Bash(deploy:*)'],
    ] as const) {
      const { allow, audit } = both(command, rule, { ...open, guard: true })
      expect(allow, `${command} as Allow`).not.toBe('allow')
      expect(audit, `${command} as Audit`).not.toBe('audit')
    }
  })

  it('asks about a line it names only in part, rather than let it run unsaved or reach the classifier', () => {
    expect(bash('deploy a && terraform apply', { ...open, rules: [AUDIT] })).toMatchObject({
      verdict: 'ask',
      rule: 'rule:1',
    })
    const rules = [AUDIT, ['allow', 'Bash(terraform:*)']] as const
    expect(bash('deploy a && terraform apply', { ...open, rules })).toMatchObject({ verdict: 'audit', rule: 'rule:1' })
  })

  it('leaves a plan, a question and an edit in plan mode to the user', () => {
    const rules = [
      ['audit', 'ExitPlanMode'],
      ['audit', 'AskUserQuestion'],
      ['audit', 'Edit'],
    ] as const
    expect(decideClaude('ExitPlanMode', { plan: 'x' }, { rules }).verdict).toBe('ask')
    expect(decideClaude('AskUserQuestion', {}, { rules }).verdict).toBe('ask')
    expect(decideClaude('Edit', { file_path: `${CWD}/a.ts` }, { mode: 'plan', rules }).verdict).toBe('ask')
  })

  it('says nothing of a call it does not name', () => {
    expect(bash('terraform apply', { ...open, rules: [AUDIT] })).toEqual(bash('terraform apply', open))
  })
})
