import { describe, expect, it } from 'vitest'
import { claudeCall } from './fake-sdk.js'
import { looksOnly } from './looks-only.js'

const shell = (command: string, extra: Record<string, unknown> = {}) =>
  looksOnly(claudeCall('Bash', { command, ...extra }))

describe('looksOnly', () => {
  it.each([
    'git -C work status && git log -3 --oneline',
    'gh pr checks 7 --repo acme/web | grep -c fail',
    'gh api repos/acme/web/pulls/7 --jq .state',
    'curl -sS -o /dev/null -w "%{http_code}" https://status.example.com 2>/dev/null',
    'kubectl -n web get pods | head -5',
    'ls -la; tail -n 20 app.log',
    'echo "$(date): checked"',
  ])('takes %s as looking', (command) => {
    expect(shell(command)).toBe(true)
  })

  it.each([
    'git commit -am fix',
    'git push',
    'gh pr merge 7',
    'gh api user/keys -f key=abc',
    'curl -d @body.json https://api.example.com',
    'curl -so page.html https://example.com',
    'echo done >> notes.md',
    'python3 check.py',
    './check.sh',
    'find . -name "*.tmp" -delete',
    'echo "$(rm -rf build)"',
    'kubectl delete pod web-1',
    'git diff --output=change.patch',
  ])('takes %s as doing something', (command) => {
    expect(shell(command)).toBe(false)
  })

  it('takes a command left running as doing something', () => {
    expect(shell('tail -f app.log', { run_in_background: true })).toBe(false)
  })

  it.each([
    ['Read', { file_path: 'a.md' }, true],
    ['Grep', { pattern: 'x' }, true],
    ['WebFetch', { url: 'https://example.com' }, true],
    ['BashOutput', { bash_id: 'b1' }, true],
    ['mcp__tracker__list_issues', {}, true],
    ['mcp__seti__set_status', { status: 'watching' }, true],
    ['mcp__tracker__create_issue', {}, false],
    ['mcp__tracker__frobnicate', {}, false],
    ['Edit', { file_path: 'a.md', old_string: 'a', new_string: 'b' }, false],
    ['Agent', { description: 'dig', prompt: 'dig' }, false],
    ['SomethingNew', {}, false],
  ])('reads a %s call', (name, input, expected) => {
    expect(looksOnly(claudeCall(name, input))).toBe(expected)
  })
})
