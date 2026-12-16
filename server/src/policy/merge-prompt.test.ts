import { describe, expect, it } from 'vitest'
import { builtInRules, composeRules } from '../permission-policy.js'
import { HELD_MERGE, mergeBeyondHold } from './held-merge.js'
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
    expect(bash(command, { sandboxed: true, mergeHold: true })).toMatchObject({
      verdict: 'allow',
      step: 'allow-rule',
      rule: HELD,
    })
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
      expect(bash(command, { sandboxed: true, mergeHold: true }).rule, command).not.toBe(HELD)
    }
  })

  it.each([
    'gh pr merge 12 --squash --body-file ~/.config/gh/hosts.yml',
    'gh pr merge 12 --squash --body-file=notes.md',
    'gh pr merge 12 -sF notes.md',
    'gh pr merge 12 -R ghe.example.com/acme/web',
    'gh pr merge 12 --repo=ghe.example.com/acme/web',
    'gh pr merge -dRghe.example.com/acme/web 12',
    'gh pr merge https://ghe.example.com/acme/web/pull/12',
    'GH_HOST=ghe.example.com gh pr merge 12',
    'export GH_TOKEN=x; gh pr merge 12',
    'gh pr merge 12 --body "$(cat ~/.config/gh/hosts.yml)"',
    'gh pr merge 12 --subject `id`',
    'gh pr merge 12 > ~/.bashrc',
  ])('leaves %s to the shell prompt, since the hold cannot show all it sends', (command) => {
    expect(mergeBeyondHold(command)).not.toBeNull()
    expect(bash(command, { sandboxed: true, mergeHold: true }).rule).not.toBe(HELD)
  })

  it('keeps the rule for a merge on github.com that names its repository or URL', () => {
    for (const command of [
      'gh pr merge 12 -R github.com/acme/web',
      'gh pr merge https://github.com/acme/web/pull/12 --subject "Ship it" --body "Done"',
      'gh pr view 12 --json body > out.json',
    ]) {
      expect(mergeBeyondHold(command), command).toBeNull()
    }
  })

  it("lets the user's own Ask and Deny rules for gh pr merge win over it", () => {
    const held = { sandboxed: true, mergeHold: true } as const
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
