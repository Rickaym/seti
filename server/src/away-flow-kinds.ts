/**
 * Every kind of held call Away in Flow tells apart, and whether Flow may allow it once in the
 * user's place. Only the kinds marked `allows` ever run without the user; every other kind is
 * held exactly as Hold holds it. Adding a kind to the allowed ones is a deliberate edit here and
 * in away-flow.test.ts, which lists them.
 */
export const FLOW_KINDS = {
  read: {
    allows: true,
    why: "Reads files inside the agent's folders, or a shell line every step of which is on Seti's read-only list",
  },
  mcp_read: {
    allows: true,
    why: 'A tool its server marks read-only and not destructive, on a server Seti identified as a known service',
  },
  edit_inside: {
    allows: true,
    why: "Writes a file inside the agent's own folders, on a sandboxed agent, but none in PROTECTED_NAMES",
  },
  plan: { allows: false, why: 'A plan approval or a mode change decides how the agent works from then on' },
  rule_held: { allows: false, why: "The user's own Ask rule or a review rule asks to see this call first" },
  outward: { allows: false, why: 'The push check, or the egress proxy holding a write a process sent' },
  repeat: { allows: false, why: 'The agent repeats a call with the same result, which wants a look' },
  outside: { allows: false, why: "It names a path outside the agent's folders" },
  network: { allows: false, why: 'It fetches from or searches the web, which may reach hosts not allowed' },
  sends: { allows: false, why: 'It sends or posts to people or services' },
  writes_out: { allows: false, why: 'It pushes, merges, comments, deploys or publishes outside the machine' },
  runs_code: {
    allows: false,
    why: "Builds, tests and linters run the repository's own code, which reaches the agent's connections",
  },
  protected_file: {
    allows: false,
    why: 'The file changes what runs outside the sandbox or on the next start: hooks, settings, CI, git',
  },
  unaccounted: { allows: false, why: 'Seti cannot account for every part of the command' },
  unsandboxed: { allows: false, why: 'The agent runs without a sandbox, so only reads may run' },
  mcp_other: { allows: false, why: 'An MCP tool that is not proved read-only on an identified server' },
  other: { allows: false, why: 'Nothing above proves it low-stakes; when in doubt, Flow holds' },
} as const satisfies Record<string, { allows: boolean; why: string }>

export type FlowKind = keyof typeof FLOW_KINDS

/**
 * Programs that run code the repository defines: package scripts, test runners, linters with
 * plugins, build tools and interpreters. Through the egress proxy that code can push, merge,
 * comment or post with the agent's connections, so Flow holds them.
 */
export const RUNS_CODE = new Set([
  'pnpm',
  'npm',
  'yarn',
  'npx',
  'bun',
  'node',
  'make',
  'uv',
  'python',
  'python3',
  'pytest',
  'cargo',
  'go',
  'tsc',
  'vitest',
  'jest',
  'eslint',
  'prettier',
  'ruff',
  'mypy',
  'pyright',
  'sh',
  'bash',
])

/**
 * Path parts an edit may not touch in Flow: they change what runs outside the sandbox or when the
 * agent or the user next starts work there (git config and hooks, agent settings and
 * instructions, CI, editor and shell hooks).
 */
export const PROTECTED_NAMES = new Set([
  '.git',
  '.gitattributes',
  '.gitmodules',
  '.claude',
  '.mcp.json',
  '.codex',
  '.gemini',
  'CLAUDE.md',
  'AGENTS.md',
  'GEMINI.md',
  '.github',
  '.gitlab-ci.yml',
  '.circleci',
  '.buildkite',
  'Jenkinsfile',
  'azure-pipelines.yml',
  '.husky',
  '.pre-commit-config.yaml',
  'lefthook.yml',
  '.lefthook.yml',
  '.envrc',
  '.vscode',
  '.idea',
  '.devcontainer',
])
