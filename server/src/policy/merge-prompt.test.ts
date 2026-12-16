import { describe, expect, it } from 'vitest'
import { builtInRules, composeRules, HELD_MERGE } from '../permission-policy.js'
import { bash } from './policy-fixtures.js'

const HELD = `builtin:allow:${HELD_MERGE}`

/** Every form of `gh pr merge` an agent writes: method, auto, admin, repository, URL, folder. */
const MERGES = [
  'gh pr merge 12 --squash',
  'gh pr merge 12 --rebase',
  'gh pr merge 12 --merge --delete-branch',
  'gh pr merge 12 --auto --squash',
  'gh pr merge 12 --admin --squash',
  'gh pr merge 12 -R acme/web --squash',
  'gh pr merge --repo acme/web 12 -s -d',
  'gh pr merge https://github.com/acme/web/pull/12 --squash',
  'cd /home/me/work/app && gh pr merge 12 --squash',
]

describe("an agent's gh pr merge at the shell", () => {
  it.each(MERGES)('runs %s on the built-in rule, before any classifier, where the write hold sees it', (command) => {
    for (const sandboxed of [true, false]) {
      expect(bash(command, { sandboxed, mergeHold: true })).toMatchObject({
        verdict: 'allow',
        step: 'allow-rule',
        rule: HELD,
      })
    }
  })

  it('leaves it to the classifier, or asks, where the hold does not see the merge', () => {
    const command = 'gh pr merge 12 --squash'
    expect(bash(command, { sandboxed: false })).toMatchObject({ verdict: 'defer', step: 'mode' })
    expect(bash(command, { sandboxed: true })).toMatchObject({ verdict: 'defer', step: 'mode' })
    expect(bash(command, { sandboxed: false, classifier: false, mode: 'ask' })).toMatchObject({ verdict: 'ask' })
  })

  it('allows nothing wider: no other gh write, no gh api, no git push, no line with another step', () => {
    for (const command of [
      'gh api -X PUT repos/acme/web/pulls/12/merge -f merge_method=squash',
      'gh api graphql -f query=\'mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }\'',
      'git push origin main',
      'gh pr close 12',
      'gh pr merge 12 --squash && git push origin main',
      'gh pr merge 12 --squash; curl -X PUT https://api.github.com/repos/acme/web/pulls/13/merge',
      'gh pr mergeall 12',
      'env GH_TOKEN=x gh pr merge 12 --squash',
    ]) {
      expect(bash(command, { sandboxed: false, mergeHold: true }).rule, command).not.toBe(HELD)
    }
  })

  it("lets the user's own Ask and Deny rules for gh pr merge win over it", () => {
    const held = { sandboxed: false, mergeHold: true } as const
    expect(bash('gh pr merge 12 --squash', { ...held, rules: [['ask', 'Bash(gh pr merge:*)']] })).toMatchObject({
      verdict: 'ask',
      step: 'ask-rule',
      rule: 'rule:1',
    })
    expect(bash('gh pr merge 12 --admin', { ...held, rules: [['ask', 'Bash(gh pr merge * --admin*)']] })).toMatchObject(
      { verdict: 'ask', rule: 'rule:1' },
    )
    expect(bash('gh pr merge 12 --squash', { ...held, rules: [['deny', 'Bash(gh pr merge:*)']] })).toMatchObject({
      verdict: 'deny',
      step: 'deny-rule',
    })
    expect(
      bash('gh pr merge 12 --squash', { ...held, mode: 'bypass', rules: [['deny', 'Bash(gh pr merge:*)']] }),
    ).toMatchObject({ verdict: 'deny' })
  })

  it('hands Claude Code the rule only while the hold sees the merge, under its own scope', () => {
    expect(builtInRules()).toContainEqual({ behavior: 'allow', rule: HELD_MERGE, applies: 'held' })
    const rules = (mergeHold: boolean, sandboxed: boolean) =>
      composeRules({ builtIn: builtInRules(), sandboxed, mergeHold, stored: [], fixedDeny: [] }).allow
    expect(rules(true, true)).toContain(HELD_MERGE)
    expect(rules(true, false)).toContain(HELD_MERGE)
    expect(rules(false, true)).not.toContain(HELD_MERGE)
    expect(rules(false, false)).not.toContain(HELD_MERGE)
  })
})
