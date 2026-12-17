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
import { MASTER_CONFIG, MASTER_FILES, MASTER_HOSTS, masterSocket } from './ssh-master.js'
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

/** Writes the masters' config and their hosts, each with the chain digest it was written for. */
export function writeMasterFiles(masterDir: string, plan: SshPlan, proxy: SandboxSshPaths['proxy']): void {
  const hosts = passwordHosts(plan.hosts).map((alias) => `${alias} ${chainDigest(plan.hosts, alias, plan.knownHosts)}`)
  replaceFile(path.join(masterDir, MASTER_CONFIG), masterConfig(plan.hosts, proxy), 0o600)
  replaceFile(path.join(masterDir, MASTER_HOSTS), hosts.join('\n'), 0o600)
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
  for (const folder of [dir, masterDir, muxDir]) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  }
  writePublicKeys(dir, plan.publicKeys)
  const inside = path.join(home, '.ssh')
  const config = sandboxSshConfig(renderHosts(plan.hosts, inside, SANDBOX_SSH_MUX), {
    proxy,
    knownHosts: path.join(inside, 'known_hosts'),
  })
  replaceFile(path.join(dir, 'config'), config, 0o600)
  replaceFile(path.join(dir, 'known_hosts'), plan.knownHosts, 0o644)
  writeMasterFiles(masterDir, plan, proxy)
  return { dir, agentDir: path.join(taskDir, 'ssh-agent'), muxDir }
}
