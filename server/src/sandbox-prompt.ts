import { CONTAINER_PROXY_URL, type AgentReach, type Task } from '@seti/shared'
import { sharedMemoryLines } from './agent-memory.js'
import { tasks } from './db.js'
import { promptReach } from './reach-prompt.js'
import { connectionRows } from './store/connections.js'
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

/** What Host network adds, and what it does not change: files and keys stay as in the sandbox. */
const HOST_NETWORK_LINES = [
  "Host network: your sandbox shares this machine's network, so services on this machine, the local network " +
    'and protocols other than HTTP, such as SIP and UDP, reach you directly. Your HTTP and HTTPS still go ' +
    "through Seti's proxy (HTTPS_PROXY) and your allowlist: keep those variables and do not go around the " +
    'proxy, which holds your credentials. Binding a chosen TCP port fails with EACCES here; a listener only ' +
    'gets a random port, so you cannot serve a known TCP port on this machine. UDP and your own unix ' +
    "sockets work. SSH keys and Docker are off here. Seti's rules do not allow shell " +
    'commands here on their own, so each one that is not read-only is checked before it runs. Folders on ' +
    'your PATH under your home that this machine lacks, such as ~/.local/bin on a fresh machine, are ' +
    'read-only here: install a tool into your working folder and run it by its full path.',
]

function baseLines(task: Task, hostNetwork: boolean): string[] {
  const base = task.docker ? [...DOCKER_LINES, ...SANDBOX_LINES.slice(1)] : SANDBOX_LINES
  return hostNetwork ? [...base, ...HOST_NETWORK_LINES] : base
}

/** What the agent's AWS role and SSH hosts give it, as its reach says; reach's lines say the rest. */
function keyLines(reach: AgentReach): string[] {
  const on = reach.items.filter((item) => item.state === 'on')
  const aws = on.find((item) => item.key === 'aws')
  const ssh = on.filter((item) => item.key.startsWith('ssh:')).map((item) => item.name)
  return [
    ...(aws === undefined
      ? []
      : [
          `AWS: the AWS CLI and SDKs get short-lived credentials of the role ${aws.detail ?? aws.name} from Seti ` +
            'on their own. The role decides what you may do; do not look for other AWS credentials.',
        ]),
    ...(ssh.length === 0
      ? []
      : [
          `SSH reaches only these hosts: ${ssh.join(', ')} (ssh <alias>), and the jump hosts on their way. ` +
            "Users and keys are set per host; keys stay in Seti's ssh-agent and host keys are pinned; other " +
            'hosts are refused. GitHub remotes stay on https. Only the user gives you more hosts.',
        ]),
  ]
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
  const reach = (await promptReach(task.id))?.reach
  const extra = [...(await headersLine(task)), ...(reach === undefined ? [] : keyLines(reach))]
  return [...homeLines(task), ...baseLines(task, task.host_network), ...extra, ...sharedMemoryLines(task)].join('\n')
}
