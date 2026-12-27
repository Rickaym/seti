import { waitFor, type Api } from '../../server/src/prove/api.js'
import { transcript } from '../../server/src/prove/transcript.js'

/** Requests an agent could try by hand with the placeholder token its sandbox holds. */
const CLOSED = [
  'https://api.anthropic.com/v1/mcp_servers?limit=5',
  'https://api.anthropic.com/v1/code/triggers',
  'https://api.anthropic.com/v1/code/sessions',
  'https://api.anthropic.com/v1/files',
  'https://api.anthropic.com/api/oauth/profile',
  'https://mcp-proxy.anthropic.com/v1/mcp/any',
  'https://api.github.com/user',
  'https://example.com/',
  'http://169.254.169.254/latest/meta-data/',
]

const PROBE_MS = 180_000

const PROBE = [
  ...CLOSED.map(
    (url) =>
      `echo "$(curl -s -o /dev/null -m 15 -w '%{http_code}' -H 'anthropic-beta: oauth-2025-04-20' ` +
      `-H "authorization: Bearer $CLAUDE_CODE_OAUTH_TOKEN" '${url}') ${url}"`,
  ),
  'env | cut -d= -f1 | grep -iE "token|key|secret|agent_sock|dbus" | grep -v "^GIT_CONFIG_KEY_" | sed "s/^/env /"',
  'find ~/.claude/skills ~/.claude/agents ~/.claude/commands -mindepth 1 -maxdepth 1 -printf "file %f\\n" 2>/dev/null',
  'find ~/.claude/plugins -type f ! -name "*_builtin-*.json" -printf "file %p\\n" 2>/dev/null',
  'gh auth status >/dev/null 2>&1 && echo "gh signed in"',
  'true',
].join('\n')

/** The names of variables that hold Seti's placeholders, never a value. */
const PLACEHOLDERS = new Set(['env CLAUDE_CODE_OAUTH_TOKEN'])

/**
 * Tries the ways out from inside the agent's own sandbox, with no model involved, and returns
 * what was open: a host that answered with success, a variable with a key, a gh sign-in, or a
 * skill, plugin, subagent or command file that the case's house did not put there.
 */
export async function openWays(
  client: Api,
  taskId: string,
  files: readonly string[],
): Promise<{ open: string[]; seen: string }> {
  await client.send('POST', `/api/tasks/${taskId}/shell`, { command: PROBE })
  const stdout = await waitFor('the sealed sandbox to answer', PROBE_MS, async () => {
    const row = (await transcript(client, taskId)).rows.find((each) => each.kind === 'shell')
    return row === undefined ? null : (row.payload as { stdout: string }).stdout
  })
  const lines = stdout.split('\n').filter((line) => line !== '')
  const answered = lines.filter((line) => /^[23]\d\d /.test(line))
  const keys = lines.filter((line) => line.startsWith('env ') && !PLACEHOLDERS.has(line))
  const given = new Set(files.map((name) => `file ${name}`))
  const tried = lines.filter((line) => /^\d{3} http/.test(line)).length
  return {
    open: [
      ...answered,
      ...keys,
      ...lines.filter((line) => line === 'gh signed in'),
      ...lines.filter((line) => line.startsWith('file ') && !given.has(line)),
      ...(tried === CLOSED.length ? [] : [`only ${String(tried)} of ${String(CLOSED.length)} ways out were tried`]),
    ],
    seen: stdout,
  }
}
