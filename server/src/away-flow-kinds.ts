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
    why: "Writes a file inside the agent's own folders, on a sandboxed agent",
  },
  local_check: {
    allows: true,
    why: 'Builds, tests, lints, formats or type-checks with a known tool, every step accounted for, in the sandbox',
  },
  plan: { allows: false, why: 'A plan approval or a mode change decides how the agent works from then on' },
  rule_held: { allows: false, why: "The user's own Ask rule or a review rule asks to see this call first" },
  outward: { allows: false, why: 'The push check found a write outside the user organisations' },
  repeat: { allows: false, why: 'The agent repeats a call with the same result, which wants a look' },
  outside: { allows: false, why: "It names a path outside the agent's folders" },
  network: { allows: false, why: 'It fetches from or searches the web, which may reach hosts not allowed' },
  sends: { allows: false, why: 'It sends or posts to people or services' },
  writes_out: { allows: false, why: 'It pushes, merges, comments, deploys or publishes outside the machine' },
  unaccounted: { allows: false, why: 'Seti cannot account for every part of the command' },
  unsandboxed: { allows: false, why: 'The agent runs without a sandbox, so only reads may run' },
  mcp_other: { allows: false, why: 'An MCP tool that is not proved read-only on an identified server' },
  other: { allows: false, why: 'Nothing above proves it low-stakes; when in doubt, Flow holds' },
} as const satisfies Record<string, { allows: boolean; why: string }>

export type FlowKind = keyof typeof FLOW_KINDS

/**
 * Build, test, lint, format and type-check commands Flow may run: a program and the subcommand
 * or script it must be followed by, or null for the program on its own.
 */
export const LOCAL_CHECKS: Readonly<Record<string, readonly string[] | null>> = {
  pnpm: ['test', 'build', 'lint', 'typecheck', 'check', 'format', 'run', 'exec', 'vitest', 'tsc', 'eslint'],
  npm: ['test', 'run'],
  yarn: ['test', 'build', 'lint', 'typecheck', 'format'],
  npx: ['tsc', 'vitest', 'eslint', 'prettier', 'jest'],
  cargo: ['build', 'test', 'check', 'fmt', 'clippy'],
  go: ['build', 'test', 'vet', 'fmt'],
  make: ['test', 'check', 'lint', 'build', 'fmt'],
  uv: ['run'],
  ruff: ['check', 'format'],
  tsc: null,
  vitest: null,
  jest: null,
  eslint: null,
  prettier: null,
  pytest: null,
  mypy: null,
  pyright: null,
}

/** Scripts `run` and `exec` may name, for the package managers that take them. */
export const LOCAL_SCRIPTS = new Set([
  'test',
  'build',
  'lint',
  'typecheck',
  'check',
  'format',
  'vitest',
  'tsc',
  'eslint',
  'prettier',
  'pytest',
  'ruff',
  'mypy',
  'pyright',
  'jest',
])
