/** The synchronous calls that read a folder, the step every walk repeats. */
const LISTING = ['readdirSync', 'opendirSync']

/** Every synchronous call of node:fs that touches the disk. */
const SYNC = [
  ...LISTING,
  'accessSync',
  'appendFileSync',
  'chmodSync',
  'closeSync',
  'copyFileSync',
  'cpSync',
  'existsSync',
  'fstatSync',
  'lstatSync',
  'mkdirSync',
  'mkdtempSync',
  'openSync',
  'readFileSync',
  'readSync',
  'readlinkSync',
  'realpathSync',
  'renameSync',
  'rmSync',
  'rmdirSync',
  'statSync',
  'symlinkSync',
  'truncateSync',
  'unlinkSync',
  'utimesSync',
  'writeFileSync',
]

/**
 * Server files that still list folders synchronously, each with why that cannot stall the
 * server. The list may only shrink: a test fails for a file here that no longer lists one.
 */
const LISTING_ALLOWED = {
  'server/src/folder-scans.ts': 'runs in the storage worker',
  'server/src/idle-walk.ts': 'runs in the storage worker',
  'server/src/storage-child.ts': 'the storage worker itself',
  'server/src/proc.ts': "/proc, which holds the host's processes, not anyone's files",
  'server/src/test-leaks.ts': 'tests only: /proc',
  'server/src/test-gemini-proof.ts': 'tests only',
  'server/src/test-codex-proof-suite.ts': 'tests only',
  'server/src/prove/instance.ts': "a proof run's own instance, before it starts",
  'server/src/demo/main.ts': 'the demo command, before the server starts',
  'server/src/release/prune-cli.ts': 'a command line tool, not the server',
  'server/src/release/fake-release-server.ts': 'a test server',
  'server/src/task-files-list.ts': 'one folder a request names; the recent-files walk stops at 20,000 entries',
  'server/src/task-files-search.ts': "the walk without ripgrep, which stops at the search's deadline and room",
  'server/src/workspace/sync.ts': 'the folders Seti mirrors its own data into',
  'server/src/archive-files.ts': "an archive bundle's few files",
  'server/src/backup.ts': "the backup folder's top level",
  'server/src/permissions.ts': "Seti's own settings folders at start",
  'server/src/sandbox-ca.ts': "the operator's extra certificate folder at start",
  'server/src/sandbox-mounts.ts': "a home's top level and a repository's worktree records, one folder each",
  'server/src/sandbox-moved.ts': "a moved agent's home, past the few folders Seti mounts into",
  'server/src/sandbox-nssdb.ts': "a browser database's few files",
  'server/src/sandbox-ssh-files.ts': "Seti's own public key folder",
  'server/src/session-files.ts': "the top of a sandbox home's session projects",
  'server/src/shared-tool-files.ts': "the shared tools' top folder",
  'server/src/uploads.ts': "the upload staging folder's top level",
  'server/src/user-skills.ts': "the user's skills folder's top level",
  'server/src/runtimes/claude/probe-inputs.ts': "one plugin's command or skill folder",
}

/**
 * @param {string[]} names
 * @param {string} message
 * @returns {import('eslint').Linter.RuleEntry}
 */
const restrict = (names, message) => ['error', ...names.map((property) => ({ object: 'fs', property, message }))]

/**
 * No synchronous folder listing on the server outside the files allowed, and no synchronous
 * disk call at all in the dreams, which run beside every agent's turns.
 * @returns {import('eslint').Linter.Config[]}
 */
export function syncFsFence() {
  return [
    {
      files: ['server/src/**/*.ts'],
      ignores: ['**/*.test.ts', ...Object.keys(LISTING_ALLOWED)],
      rules: {
        'no-restricted-properties': restrict(
          LISTING,
          'A synchronous walk blocks every agent and request: walk in the storage worker or with fs.promises.',
        ),
      },
    },
    {
      files: ['server/src/dreams/**/*.ts'],
      ignores: ['**/*.test.ts'],
      rules: {
        'no-restricted-properties': restrict(
          SYNC,
          'A dream runs beside every agent: use fs.promises, and the storage worker for walks.',
        ),
      },
    },
  ]
}
