import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { findBinary } from './binaries.js'
import { writeMasterFiles, writePublicKeys } from './sandbox-ssh-files.js'
import { sshAgentSocket, stopSshAgent } from './ssh-agent.js'
import { hostMap, knownName, sshChain } from './ssh-config.js'
import { hostKeys, knownHostsText, publicKeys } from './ssh-files.js'
import { masterSocket, type MasterDirs } from './ssh-master.js'
import { openSshMasters, stopSshMasters } from './ssh-masters.js'
import { masterLogins } from './ssh-passwords.js'
import { noteRefusal } from './ssh-refusals.js'
import { acceptHostKeys } from './ssh-scan.js'
import { createSshHost } from './ssh.js'
import { sshHostStore } from './store/ssh.js'
import { hostKey } from './test-ssh-server.js'

/** ssh on this machine, never blocking the loop the fake servers answer on. */
const run = async (args: readonly string[]) => promisify(execFile)(findBinary('ssh'), [...args], { timeout: 20_000 })

/** Masters run as a task's would, connecting directly, with nothing of a real sandbox around them. */
export function mastersHarness(root: string, password: string) {
  const opened: string[] = []
  const agents: string[] = []

  const fields = (port: number) => ({
    hostname: '127.0.0.1',
    port,
    user: os.userInfo().username,
    auth: 'password' as const,
    key_id: null,
    password,
    jump: null,
    options: [],
  })

  /** A host on `port` whose key `keyName` is pinned without any login. */
  async function pinnedHost(alias: string, port: number, keyName: string): Promise<void> {
    await createSshHost(alias, fields(port))
    await acceptHostKeys([hostKey(root, keyName).line(port)])
  }

  /**
   * Readies a task's masters for `alias` as a sandbox built now would; with `jumpKeys`, the
   * masters' own ssh-agent holds the keys of its key jump hosts.
   */
  async function open(taskId: string, alias: string, jumpKeys = false): Promise<MasterDirs> {
    const base = path.join(root, taskId)
    const dirs = { files: path.join(base, 'files'), master: path.join(base, 'master'), mux: path.join(base, 'mux') }
    for (const dir of Object.values(dirs)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const hosts = sshChain(hostMap(await sshHostStore.list()), alias)
    const knownHosts = await knownHostsText(new Set(hosts.map(knownName)))
    fs.writeFileSync(path.join(dirs.files, 'known_hosts'), knownHosts)
    writePublicKeys(dirs.files, await publicKeys(hosts))
    writeMasterFiles(dirs.master, { hosts, knownHosts, publicKeys: {} }, null)
    const masterDirs = { ...dirs, agent: path.join(base, 'agent'), run: null }
    if (jumpKeys) {
      await sshAgentSocket(`test-${taskId}`, masterDirs.agent, async () => hostKeys(hosts))
      agents.push(`test-${taskId}`)
    }
    openSshMasters(taskId, masterDirs, {
      load: async () => masterLogins(await sshHostStore.list()),
      refused: async (refusal) => noteRefusal(refusal.alias, refusal.digest, refusal.reason),
    })
    opened.push(taskId)
    return masterDirs
  }

  /** Runs a command on the host through the master, as the agent's ssh does; false when it fails. */
  async function use(dirs: MasterDirs, alias: string, command = 'true'): Promise<boolean> {
    const args = ['-F', '/dev/null', '-S', masterSocket(dirs.mux, alias), '-o', 'ControlMaster=no']
    const options = ['-o', 'BatchMode=yes', '-o', 'ProxyCommand=false']
    return run([...args, ...options, alias, command]).then(
      () => true,
      () => false,
    )
  }

  /** Asks the master for a stdio forward, as the agent can; false when it is refused. */
  async function stdioForward(dirs: MasterDirs, alias: string): Promise<boolean> {
    const args = ['-F', '/dev/null', '-S', masterSocket(dirs.mux, alias), '-o', 'ControlMaster=no']
    return run([...args, '-W', '127.0.0.1:1', alias]).then(
      () => true,
      () => false,
    )
  }

  /** Ends the master as the agent can, with `ssh -O exit`. */
  async function exit(dirs: MasterDirs, alias: string): Promise<void> {
    await run(['-F', '/dev/null', '-S', masterSocket(dirs.mux, alias), '-O', 'exit', alias])
  }

  const up = (dirs: MasterDirs, alias: string) => fs.existsSync(masterSocket(dirs.mux, alias))

  async function close(): Promise<void> {
    await Promise.all(opened.splice(0).map(stopSshMasters))
    await Promise.all(agents.splice(0).map(stopSshAgent))
  }

  return { fields, pinnedHost, open, use, stdioForward, exit, up, close }
}

export const settle = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
