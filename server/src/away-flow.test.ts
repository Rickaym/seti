import { describe, expect, it } from 'vitest'
import { FLOW_KINDS, type FlowKind } from './away-flow-kinds.js'
import { flowAllows, flowKind, type FlowCall, type FlowContext } from './away-flow.js'

const CWD = '/work/agent'
const KNOWN: Record<string, 'gmail' | 'slack'> = { gmail: 'gmail', slack: 'slack' }

function context(overrides: Partial<FlowContext> = {}): FlowContext {
  return {
    task: { id: 't1', cwd: CWD, dirs: ['/work/shared'] },
    setiFiles: ['/work/shared/chat.md', '/work/shared/secrets'],
    sandboxed: true,
    identify: async (server) => Promise.resolve(KNOWN[server] ?? null),
    readOnlyTool: (server, tool) => server === 'gmail' && tool === 'search_threads',
    sends: async (rule) => Promise.resolve(rule === 'mcp__slack__send_message' || rule === 'mcp__gmail__send_message'),
    ...overrides,
  }
}

const bash = (command: string): FlowCall => ({ tool: 'Bash', input: { command }, kind: 'tool' })
const edit = (file: string): FlowCall => ({ tool: 'Edit', input: { file_path: `${CWD}/${file}` }, kind: 'tool' })

/** Real request shapes, each with the kind Flow must read it as. */
const CASES: readonly [string, FlowCall, FlowKind, Partial<FlowContext>?][] = [
  ['a file read inside', { tool: 'Read', input: { file_path: `${CWD}/src/a.ts` }, kind: 'tool' }, 'read'],
  ['a search inside', { tool: 'Grep', input: { pattern: 'x', path: 'src' }, kind: 'tool' }, 'read'],
  ['a read-only shell line', bash('git status && ls src'), 'read'],
  ['a read-only Gmail search', { tool: 'mcp__gmail__search_threads', input: { q: 'x' }, kind: 'tool' }, 'mcp_read'],
  ['an edit inside', { tool: 'Edit', input: { file_path: `${CWD}/a.ts` }, kind: 'tool' }, 'edit_inside'],
  [
    'a write in a shared folder',
    { tool: 'Write', input: { file_path: '/work/shared/b.md' }, kind: 'tool' },
    'edit_inside',
  ],
  ['tests, which run repository code', bash('pnpm test'), 'runs_code'],
  ['a build then tests', bash('pnpm run build && pnpm exec vitest run'), 'runs_code'],
  ['cargo checks', bash('cargo fmt && cargo test'), 'runs_code'],
  ['uv pytest', bash('uv run pytest -q tests'), 'runs_code'],
  ['make test', bash('make test'), 'runs_code'],
  ['a linter with plugins', bash('eslint src'), 'runs_code'],
  ['a script of the repo', bash('node scripts/release.js'), 'runs_code'],
  ['a shell script', bash('sh tests.sh'), 'runs_code'],
  ['package.json, which a later run would execute, is still only an edit', edit('package.json'), 'edit_inside'],
  ['git config', edit('.git/config'), 'protected_file'],
  ['a git hook', edit('.git/hooks/pre-push'), 'protected_file'],
  ['git attributes', edit('.gitattributes'), 'protected_file'],
  ['Claude settings', edit('.claude/settings.json'), 'protected_file'],
  ['a Claude hook', edit('.claude/hooks/stop.sh'), 'protected_file'],
  ['the MCP list', edit('.mcp.json'), 'protected_file'],
  ['Codex settings', edit('.codex/config.toml'), 'protected_file'],
  ['agent instructions', edit('CLAUDE.md'), 'protected_file'],
  ['a CI workflow', edit('.github/workflows/ci.yml'), 'protected_file'],
  ['GitLab CI', edit('.gitlab-ci.yml'), 'protected_file'],
  ['a husky hook', edit('.husky/pre-commit'), 'protected_file'],
  ['pre-commit config', edit('.pre-commit-config.yaml'), 'protected_file'],
  ['direnv', edit('.envrc'), 'protected_file'],
  ['editor tasks', edit('.vscode/tasks.json'), 'protected_file'],
  ['a nested repo config', edit('vendor/lib/.git/config'), 'protected_file'],
  ["Seti's chat file", { tool: 'Write', input: { file_path: '/work/shared/chat.md' }, kind: 'tool' }, 'protected_file'],
  ["Seti's secrets", { tool: 'Write', input: { file_path: '/work/shared/secrets/K' }, kind: 'tool' }, 'protected_file'],
  ['a plan approval', { tool: 'ExitPlanMode', input: { plan: 'x' }, kind: 'tool' }, 'plan'],
  ['an Ask rule hold', { ...bash('pnpm test'), caution: 'ask_rule' }, 'rule_held'],
  ['a review rule hold', { tool: 'mcp__gmail__search_threads', input: {}, kind: 'review' }, 'rule_held'],
  ['the push check', { ...bash('git push origin main'), caution: 'outward' }, 'outward'],
  ['a repeat', { ...bash('pnpm test'), kind: 'repeat' }, 'repeat'],
  ['a write a process sent, held at the proxy', { tool: 'git push', input: {}, kind: 'egress' }, 'outward'],
  ['a path outside', { tool: 'Read', input: { file_path: '/etc/shadow' }, kind: 'tool' }, 'outside'],
  ['an edit outside', { tool: 'Edit', input: { file_path: '/home/u/.bashrc' }, kind: 'tool' }, 'outside'],
  ['a blocked path', { tool: 'Read', input: { file_path: 'a' }, kind: 'tool', caution: 'folder' }, 'outside'],
  ['a web fetch', { tool: 'WebFetch', input: { url: 'https://example.com' }, kind: 'tool' }, 'network'],
  ['a Slack send', { tool: 'mcp__slack__send_message', input: { text: 'hi' }, kind: 'tool' }, 'sends'],
  ['a Gmail send', { tool: 'mcp__gmail__send_message', input: {}, kind: 'tool' }, 'sends'],
  ['a push', bash('git push origin main'), 'writes_out'],
  ['a merge', bash('gh pr merge 12 --squash'), 'writes_out'],
  ['a PR comment', bash('gh pr comment 12 --body hi'), 'writes_out'],
  ['a substitution', bash('pnpm test $(cat list)'), 'unaccounted'],
  ['a subshell', bash('(cd .. && rm -rf x)'), 'unaccounted'],
  ['a delete', bash('rm -rf build'), 'other'],
  ['history rewrite', bash('git reset --hard origin/main'), 'other'],
  ['a publish', bash('npm publish'), 'runs_code'],
  ['a deploy script', bash('npm run deploy'), 'runs_code'],
  ['a curl', bash('curl https://example.com'), 'other'],
  ['a check of a path outside', bash('pnpm exec tsc -p /etc'), 'runs_code'],
  ['an unknown MCP tool', { tool: 'mcp__notes__create', input: {}, kind: 'tool' }, 'mcp_other'],
  ['an unannotated Gmail tool', { tool: 'mcp__gmail__label_thread', input: {}, kind: 'tool' }, 'mcp_other'],
  ['tests unsandboxed', bash('pnpm test'), 'runs_code', { sandboxed: false }],
  [
    'an edit unsandboxed',
    { tool: 'Edit', input: { file_path: `${CWD}/a.ts` }, kind: 'tool' },
    'unsandboxed',
    { sandboxed: false },
  ],
  ['a read unsandboxed', bash('git status'), 'read', { sandboxed: false }],
  ['an unknown tool', { tool: 'Task', input: {}, kind: 'tool' }, 'other'],
]

describe('Away in Flow', () => {
  it.each(CASES)('reads %s as its kind', async (_name, call, kind, overrides) => {
    expect(await flowKind(call, context(overrides))).toBe(kind)
  })

  it('allows only reads, proved MCP reads and edits inside', () => {
    const allowing = Object.entries(FLOW_KINDS)
      .filter(([, kind]) => kind.allows)
      .map(([name]) => name)
    expect(allowing).toEqual(['read', 'mcp_read', 'edit_inside'])
    for (const [, , kind] of CASES) {
      expect(flowAllows(kind)).toBe(allowing.includes(kind))
    }
  })
})
