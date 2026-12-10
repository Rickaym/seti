import { CONTAINER_PROXY_URL, type Task } from '@seti/shared'
import { taskSsh } from './agent-access.js'
import { sharedMemoryLines } from './agent-memory.js'
import { taskAws } from './aws-access.js'
import { tasks } from './db.js'
import type { SshReach } from './ssh-config.js'
import { connectionRows } from './store/connections.js'
import { profiles } from './store/credentials.js'
import { sandboxPolicy } from './store/sandbox.js'

const PRIVATE_HOME = "You run in Seti's sandbox, in a private home that holds none of the user's files or checkouts."

/**
 * Where a sandboxed agent's files live: a private home, or for an older agent the user's too. A
 * rooted agent's home is one of its own folders, so what it writes there stays.
 */
function homeLines(task: Task): string[] {
  if (task.home_access) {
    return [
      "You run in Seti's sandbox. The home directory shows the user's code checkouts at their usual paths.",
      'Create new worktrees or clones under ~/work/<name>; other new folders in ~ stay inside the sandbox.',
    ]
  }
  return task.root === null
    ? [PRIVATE_HOME, 'Only your own folders reach the host; anything else you write in ~ stays inside the sandbox.']
    : [PRIVATE_HOME]
}

const SANDBOX_LINES = [
  'Dotfiles, ~/.seti, ~/.ssh, cloud credentials and the Docker socket are not available.',
  "Seti's proxy adds the credentials for GitHub and the Claude API: use https remotes and do not look for tokens.",
  "Where Seti's proxy set or swapped in a credential, the answer's x-seti-proxy header says which; read it " +
    '(curl -i) before guessing about a 401 or 403.',
]

/** What a sandbox with Docker on says in place of the line that the Docker socket is missing. */
const DOCKER_LINES = [
  'Dotfiles, ~/.seti, ~/.ssh and cloud credentials are not available.',
  'Docker: docker, docker compose and BuildKit work with an engine of your own (DOCKER_HOST is set). It sees ' +
    'only what you see, and its storage is yours alone. Containers share your localhost: published ports and ' +
    '`network_mode: host` services answer on 127.0.0.1 here. Pulls, builds and containers reach the internet ' +
    `only through your allowlist; containers and builds get the proxy (${CONTAINER_PROXY_URL}) in their ` +
    'environment, so add any registry you pull from to your allowlist. --privileged does not work, and ' +
    'containers on your localhost (host network) get no NET_ADMIN, NET_RAW or SYS_ADMIN. If docker ' +
    'cannot connect, /tmp/seti-containers/engine.log says why.',
]

const baseLines = (task: Task) => (task.docker ? [...DOCKER_LINES, ...SANDBOX_LINES.slice(1)] : SANDBOX_LINES)

async function awsLine(task: Task): Promise<string> {
  const profile = await profiles.get(task.profile_id)
  const role = profile?.aws.role_arn ?? null
  const region = profile?.aws.region ?? ''
  if (role === null) {
    return (
      'AWS is on for this task, but its credentials have no role yet, so AWS calls fail until the user ' + 'sets one.'
    )
  }
  return (
    `AWS: the AWS CLI and SDKs get short-lived credentials of ${role} from Seti on their own, in ${region}. ` +
    'The role decides what you may do; do not look for other AWS credentials.'
  )
}

function sshLine(aliases: readonly string[]): string {
  return (
    `SSH reaches only these hosts: ${aliases.join(', ')} (ssh <alias>), and the jump hosts on their way. ` +
    "Users and keys are set per host; keys stay in Seti's ssh-agent and host keys are pinned; other hosts " +
    'are refused. GitHub remotes stay on https. Only the user gives you more hosts.'
  )
}

const OFF_LIST_MAX = 8

const ASK_USER =
  'If your task needs one, say in your message which one and why; the user turns it on, ' +
  'with /seti:access ssh <alias> on, /seti:access aws on or your access dialog.'

/** SSH hosts with a login and the AWS role that are off for the agent, and how to get them. */
async function offLines(task: Task, ssh: SshReach, aws: boolean): Promise<string[]> {
  const hosts = [...ssh.missing].flatMap(([alias, gaps]) =>
    gaps.length === 0 && !ssh.enabled.includes(alias) ? [alias] : [],
  )
  const role = !aws && ((await profiles.get(task.profile_id))?.aws.role_arn ?? null) !== null
  const more = hosts.length > OFF_LIST_MAX ? [`${String(hosts.length - OFF_LIST_MAX)} more`] : []
  const off = [
    ...(hosts.length === 0 ? [] : [`SSH hosts ${[...hosts.slice(0, OFF_LIST_MAX), ...more].join(', ')}`]),
    ...(role ? ['AWS'] : []),
  ]
  return off.length === 0 ? [] : [`Off for you: ${off.join('; ')}. ${ASK_USER}`]
}

/** Names the hosts Seti adds a connection's header on, so the agent calls them without a token. */
async function headersLine(task: Task): Promise<string[]> {
  const rows = (await connectionRows.ofProfile(task.profile_id)).filter((row) => row.header !== null)
  if (rows.length === 0) {
    return []
  }
  const hosts = [...new Set(rows.flatMap((row) => row.hosts))].join(', ')
  return [`Seti's proxy also signs requests to ${hosts}: call them without a token and do not look for one.`]
}

const HOST_PROXY_LINES = [
  "You run outside Seti's sandbox, with Seti's proxy on: HTTPS_PROXY and the CA variables send your " +
    'HTTP through it, and it adds the credentials for GitHub and your connections. Keep those variables, ' +
    'use https remotes, and do not use or look for tokens of your own.',
  "Where Seti's proxy set or swapped in a credential, the answer's x-seti-proxy header says which; read it " +
    '(curl -i) before guessing about a 401 or 403.',
]

/** Tells an agent with Seti's proxy outside the sandbox what goes through it. */
async function hostProxyPrompt(task: Task): Promise<string> {
  return [...HOST_PROXY_LINES, ...(await headersLine(task))].join('\n')
}

/** Tells a sandboxed agent where its code is, what the sandbox leaves out and what it adds. */
export async function sandboxPrompt(taskId: string): Promise<string | null> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return null
  }
  if (!task.sandbox || !(await sandboxPolicy.get()).enabled) {
    return task.unsandboxed_proxy ? hostProxyPrompt(task) : null
  }
  const ssh = await taskSsh(task.id)
  const aws = await taskAws(task.id)
  const extra = [
    ...(await headersLine(task)),
    ...(aws ? [await awsLine(task)] : []),
    ...(ssh.usable.length === 0 ? [] : [sshLine(ssh.usable)]),
    ...(await offLines(task, ssh, aws)),
  ]
  return [...homeLines(task), ...baseLines(task), ...extra, ...sharedMemoryLines(task)].join('\n')
}
