import fs from 'node:fs'
import path from 'node:path'
import type { SshPlan } from './launch-plan.js'
import { replaceFile } from './mcp-oauth.js'
import { SANDBOX_SSH_MUX } from './sandbox-home.js'
import {
  chainDigest,
  hostMap,
  sandboxSshConfig,
  sshChain,
  type RenderHost,
  type SandboxSshPaths,
} from './ssh-config.js'
import { wakeName } from './ssh-master-wake.js'
import { MASTER_CONFIG, MASTER_FILES, MASTER_HOSTS, masterSocket, muxName } from './ssh-master.js'
import type { SshHostRow } from './store/ssh.js'

const keyFileName = (keyId: string) => `seti-${keyId}.pub`

/** Writes these public keys by key id, which ssh needs to pick a key from the agent. */
export function writePublicKeys(dir: string, keys: Readonly<Record<string, string>>): void {
  const wanted = new Set(Object.keys(keys).map(keyFileName))
  for (const file of fs.readdirSync(dir).filter((name) => /^seti-.*\.pub$/.test(name) && !wanted.has(name))) {
    fs.rmSync(path.join(dir, file), { force: true })
  }
  for (const [id, key] of Object.entries(keys)) {
    replaceFile(path.join(dir, keyFileName(id)), `${key}\n`, 0o644)
  }
}

/** Where ssh finds a host's login: its public key in `keyDir`, or its master's socket in `muxDir`. */
export const renderHosts = (hosts: readonly SshHostRow[], keyDir: string, muxDir: string): RenderHost[] =>
  hosts.flatMap((host): RenderHost[] => {
    if (host.password_id !== null) {
      return [{ host, master: masterSocket(muxDir, host.alias) }]
    }
    return host.key_id === null ? [] : [{ host, keyFile: path.join(keyDir, keyFileName(host.key_id)) }]
  })

/** The password hosts among `hosts`, each after the jump hosts it connects through. */
export function passwordHosts(hosts: readonly SshHostRow[]): string[] {
  const rows = hostMap(hosts)
  return hosts
    .filter((host) => host.password_id !== null)
    .map((host) => ({ alias: host.alias, depth: sshChain(rows, host.alias).length }))
    .toSorted((a, b) => a.depth - b.depth)
    .map((host) => host.alias)
}

/**
 * Jump hops say nothing in a master's sandbox, so every line a master reads is its target's: its
 * own ssh sets a louder level on the command line, which wins over this.
 */
const QUIET_HOPS = ['Host *', '  LogLevel QUIET', '']

/** The config the password hosts' masters read, naming the task's files where they see them. */
export function masterConfig(hosts: readonly SshHostRow[], proxy: SandboxSshPaths['proxy']): string {
  return sandboxSshConfig(renderHosts(hosts, MASTER_FILES, SANDBOX_SSH_MUX), {
    proxy,
    knownHosts: path.join(MASTER_FILES, 'known_hosts'),
    first: QUIET_HOPS,
  })
}

/** The password jump hosts `alias` connects through, outermost first. */
function passwordJumps(hosts: readonly SshHostRow[], alias: string): string[] {
  const [, ...jumps] = sshChain(hostMap(hosts), alias)
  return jumps
    .filter((hop) => hop.password_id !== null)
    .map((hop) => hop.alias)
    .toReversed()
}

/** Writes the masters' config and their hosts, each with its chain digest and password jumps. */
export function writeMasterFiles(masterDir: string, plan: SshPlan, proxy: SandboxSshPaths['proxy']): void {
  const hosts = passwordHosts(plan.hosts).map((alias) =>
    [
      alias,
      chainDigest(plan.hosts, alias, plan.knownHosts),
      passwordJumps(plan.hosts, alias).join(','),
      ...(plan.hosts.some((h) => h.alias === alias && h.fresh_connection === true) ? ['fresh'] : []),
    ].join(' '),
  )
  replaceFile(path.join(masterDir, MASTER_CONFIG), masterConfig(plan.hosts, proxy), 0o600)
  replaceFile(path.join(masterDir, MASTER_HOSTS), hosts.join('\n'), 0o600)
}

/** A password host as the task's sandbox was built: its chain digest and its password jumps. */
export interface MasterHost {
  digest: string
  fresh: boolean
  needs: string[]
}

/** The password hosts the masters' folder lists, a line each: alias, digest, jump hosts. */
export function readMasterHosts(masterDir: string): Map<string, MasterHost> {
  let text = ''
  try {
    text = fs.readFileSync(path.join(masterDir, MASTER_HOSTS), 'utf8')
  } catch {
    return new Map()
  }
  return new Map(
    text.split('\n').flatMap((line): [string, MasterHost][] => {
      const [alias, digest, needs = '', mode] = line.split(' ')
      return alias === undefined || digest === undefined
        ? []
        : [[alias, { digest, fresh: mode === 'fresh', needs: needs.split(',').filter(Boolean) }]]
    }),
  )
}

/** The scripts the agent's ssh runs for a password host, in its read-only ~/.ssh. */
const WAIT_SCRIPT = 'seti-wait'
const WHY_SCRIPT = 'seti-why'

/**
 * Before each use, ssh asks Seti on the wake socket for a master with room for one more session
 * and waits while Seti logs in. A failed fresh login must never fall back to a busy master.
 */
const waitScript = (socat: string) =>
  [
    '#!/bin/sh',
    `w=${SANDBOX_SSH_MUX}/$2`,
    'if [ "$3" = fresh ]; then',
    `  reply=$(${socat} -T 90 -u UNIX-CONNECT:"$w" STDOUT 2>/dev/null) || exit 0`,
    '  [ "$reply" = ready ] || exit 0',
    'else',
    `[ -S "$w" ] && ${socat} -T 90 -u UNIX-CONNECT:"$w" /dev/null 2>/dev/null`,
    'fi',
    'exit 1',
    '',
  ].join('\n')

/**
 * When ssh finds no master after all, as when the server ended the connection as a session
 * opened, it asks Seti for one, then says in Seti's words what happened, instead of connecting;
 * when Seti does not answer, its saved line may be stale, so it says Seti is not answering.
 */
const whyScript = (socat: string) =>
  [
    '#!/bin/sh',
    `w=${SANDBOX_SSH_MUX}/$3`,
    `f=${SANDBOX_SSH_MUX}/$1.state`,
    `if [ "$4" = denied ] && [ -S "$w" ] && [ -s "$f" ]; then cat "$f" >&2`,
    `elif [ "$4" = denied ] || ! ${socat} -T 90 -u UNIX-CONNECT:"$w" /dev/null 2>/dev/null; then`,
    '  echo "Seti is not answering, as while it restarts; try $2 again in a few seconds." >&2',
    'elif [ -s "$f" ]; then cat "$f" >&2',
    'else echo "Seti is logging in to $2; try again in a few seconds." >&2',
    'fi',
    'exit 1',
    '',
  ].join('\n')

/** The agent's ssh config: each password host waits for its master and never connects without it. */
function agentConfig(plan: SshPlan, inside: string, proxy: SandboxSshRequest['proxy']): string {
  const wait = path.join(inside, WAIT_SCRIPT)
  const why = path.join(inside, WHY_SCRIPT)
  const hosts = renderHosts(plan.hosts, inside, SANDBOX_SSH_MUX).map((render) =>
    'master' in render
      ? {
          ...render,
          fallback: `${why} ${muxName(render.host.alias)} ${render.host.alias} ${wakeName(render.host.alias)}`,
        }
      : render,
  )
  const waits = passwordHosts(plan.hosts).flatMap((alias) => {
    const fresh = plan.hosts.some((h) => h.alias === alias && h.fresh_connection === true)
    return [
      `Match originalhost ${alias} exec "${wait} ${muxName(alias)} ${wakeName(alias)}${fresh ? ' fresh' : ''}"`,
      ...(fresh
        ? ['  ControlPath none', `  ProxyCommand ${why} ${muxName(alias)} ${alias} ${wakeName(alias)} denied`]
        : []),
      '',
    ]
  })
  return sandboxSshConfig(hosts, { proxy, knownHosts: path.join(inside, 'known_hosts'), first: waits })
}

/** Where a sandbox with ssh hosts finds its ssh config, known hosts and the sockets ssh uses. */
export interface SandboxSsh {
  /** Mounted read-only at ~/.ssh inside. */
  dir: string
  /** Mounted read-only; holds only the task's agent socket. */
  agentDir: string
  /** Mounted read-only; holds only the sockets of the masters logged in to password hosts. */
  muxDir: string
}

/** What a task's sandbox ssh is made of: where it lives, its proxy and its plan. */
export interface SandboxSshRequest {
  taskDir: string
  home: string
  proxy: { socat: string; port: number }
  plan: SshPlan
}

/**
 * Writes a task's ssh files for its usable hosts. Its agent, holding only their keys, and the
 * masters, holding the passwords of its password hosts, run apart; neither value is written here.
 */
export function prepareSandboxSsh(request: SandboxSshRequest): SandboxSsh {
  const { taskDir, home, proxy, plan } = request
  const dir = path.join(taskDir, 'ssh')
  const masterDir = path.join(taskDir, 'ssh-master')
  const muxDir = path.join(taskDir, 'ssh-mux')
  for (const folder of [dir, masterDir, muxDir, path.join(taskDir, 'ssh-agent')]) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  }
  writePublicKeys(dir, plan.publicKeys)
  const inside = path.join(home, '.ssh')
  replaceFile(path.join(dir, 'config'), agentConfig(plan, inside, proxy), 0o600)
  replaceFile(path.join(dir, WAIT_SCRIPT), waitScript(proxy.socat), 0o755)
  replaceFile(path.join(dir, WHY_SCRIPT), whyScript(proxy.socat), 0o755)
  replaceFile(path.join(dir, 'known_hosts'), plan.knownHosts, 0o644)
  writeMasterFiles(masterDir, plan, proxy)
  return { dir, agentDir: path.join(taskDir, 'ssh-agent'), muxDir }
}
