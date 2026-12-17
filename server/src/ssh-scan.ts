import { execFile, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { type SshCheck, type SshKnownHost, type SshLogin, type SshScannedKey, LOGIN_REASONS } from '@seti/shared'
import { findBinary } from './binaries.js'
import { SETI_HOME } from './config.js'
import { HttpError } from './http.js'
import { masterConfig, renderHosts } from './sandbox-ssh-files.js'
import { sshAgentSocket, stopSshAgent } from './ssh-agent.js'
import { hasLogin, hostMap, knownName, sandboxSshConfig, sshChain } from './ssh-config.js'
import { hostKeys, knownHostsText, writeKeyFiles } from './ssh-files.js'
import { publicKeyInfo } from './ssh-keys.js'
import { MASTER_CONFIG, startMaster, stopMaster, type MasterDirs } from './ssh-master.js'
import { passwordOf } from './ssh-passwords.js'
import { allowLogin, refuseLogin } from './ssh-refusals.js'
import { sshChanged } from './ssh.js'
import { sshHostStore, sshKeys, sshKnownHosts, type KnownHostRow, type SshHostRow } from './store/ssh.js'

const exec = promisify(execFile)

const SCAN_TIMEOUT_MS = 30_000
const KNOWN_HOST = /^(?:[\w.-]+|\[[\w.-]+\]:\d{1,5})$/
const KEY_TYPE = /^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-[\w.@-]+)$/
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

interface KeyLine {
  host: string
  type: string
  key: string
}

function parseKeyLine(line: string): KeyLine | null {
  const [host = '', type = '', key = '', ...rest] = line.trim().split(/\s+/)
  const valid = KNOWN_HOST.test(host) && KEY_TYPE.test(type) && BASE64.test(key) && rest.length === 0
  return valid ? { host, type, key } : null
}

async function keyscan(host: string, port: number): Promise<string[]> {
  const { stdout } = await exec(findBinary('ssh-keyscan'), ['-T', '10', '-p', String(port), host], {
    timeout: SCAN_TIMEOUT_MS,
  }).catch(() => ({ stdout: '' }))
  return stdout.split('\n')
}

/** What a login attempt found: the host keys ssh learned and whether the host's key got in. */
interface Probe {
  found: string[]
  login: SshLogin
}

/** The line of ssh's stderr that says why a login failed, without its notes on added host keys. */
function loginFailure(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'ssh could not log in'
  }
  if ('killed' in error && error.killed === true) {
    return 'Timed out'
  }
  const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : ''
  const said = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('Warning: Permanently added'))
    .at(-1)
  return said?.slice(0, 300) ?? 'ssh could not log in'
}

/** A probe's folder: the task-like files ssh and the masters read, and where sockets go. */
interface ProbeDir {
  dir: string
  config: string
  found: string
  masters: MasterDirs
}

async function probeDir(chain: readonly SshHostRow[], target: SshHostRow): Promise<ProbeDir> {
  const dir = path.join(SETI_HOME, 'sandbox', `ssh-check-${randomBytes(6).toString('hex')}`)
  const masters = {
    files: path.join(dir, 'files'),
    master: path.join(dir, 'master'),
    mux: path.join(dir, 'mux'),
    agent: path.join(dir, 'agent'),
    run: null,
  }
  for (const folder of [dir, masters.files, masters.master, masters.mux]) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  }
  const known = path.join(masters.files, 'known_hosts')
  const found = path.join(dir, 'found')
  fs.writeFileSync(known, await knownHostsText(new Set(chain.map(knownName))), { mode: 0o600 })
  await writeKeyFiles(masters.files, chain)
  const relaxed = [`Host ${target.alias}`, '  StrictHostKeyChecking accept-new', `  UserKnownHostsFile ${found}`, '']
  const hosts = renderHosts(chain, masters.files, masters.mux)
  const config = path.join(dir, 'config')
  fs.writeFileSync(config, sandboxSshConfig(hosts, { proxy: null, knownHosts: known, first: relaxed }), { mode: 0o600 })
  fs.writeFileSync(path.join(masters.master, MASTER_CONFIG), masterConfig(chain, null), { mode: 0o600 })
  return { dir, config, found, masters }
}

/**
 * Logs in to a password host for a check with the masters' own rules, then lets every master log
 * in again, or stops them all after a refusal; null once it logged in, else why not.
 */
async function probeMaster(host: SshHostRow, at: ProbeDir, started: ChildProcess[]): Promise<string | null> {
  const password = await passwordOf(host)
  if (password === null) {
    return 'Its password could not be read; set it again'
  }
  const { result, child } = await startMaster(host, password, at.masters)
  if (child !== null) {
    started.push(child)
  }
  if (result.ok) {
    await allowLogin(host.alias)
    return null
  }
  const reason = result.reason ?? LOGIN_REASONS.unreached
  if (result.final) {
    await refuseLogin(host.alias, reason)
  }
  return reason
}

/**
 * Logs in to the first host of `chain` through its jump hosts, whose host keys must be trusted
 * already; the target's host keys are learned on the way, never trusted. A key host logs in on
 * that first try. A password host gets its password only on a second login, from its own
 * master, and only when `pinned`: ssh then refuses a host key the user has not trusted before
 * it sends the password.
 */
async function probeLogin(chain: readonly SshHostRow[], keyName: string, pinned: boolean): Promise<Probe> {
  const [target, ...jumps] = chain
  if (target === undefined) {
    return { found: [], login: { ok: false, detail: 'No such host' } }
  }
  const at = await probeDir(chain, target)
  const agentId = `check-${path.basename(at.dir)}`
  const started: ChildProcess[] = []
  try {
    for (const jump of jumps.toReversed().filter((hop) => hop.password_id !== null)) {
      const failed = await probeMaster(jump, at, started)
      if (failed !== null) {
        return { found: [], login: { ok: false, detail: `${jump.alias}: ${failed}` } }
      }
    }
    const socket = await sshAgentSocket(agentId, at.masters.agent, async () => hostKeys(chain))
    const env = { PATH: process.env.PATH ?? '', HOME: at.dir, SSH_AUTH_SOCK: socket }
    const args = ['-F', at.config, '-o', 'ConnectTimeout=10', '--', target.alias, 'true']
    const first = await exec(findBinary('ssh'), args, { env, timeout: SCAN_TIMEOUT_MS }).then(
      () => ({ ok: true, detail: `Logged in as ${target.user} with ${keyName}` }),
      (e: unknown) => ({ ok: false, detail: loginFailure(e) }),
    )
    const found = fs.existsSync(at.found) ? fs.readFileSync(at.found, 'utf8').split('\n') : []
    if (target.password_id === null) {
      return { found, login: first }
    }
    if (!pinned) {
      return { found, login: { ok: false, detail: 'Trust its host key, then check again to log in with the password' } }
    }
    const failed = await probeMaster(target, at, started)
    const login =
      failed === null
        ? { ok: true, detail: `Logged in as ${target.user} with its password` }
        : { ok: false, detail: failed }
    return { found, login }
  } finally {
    await Promise.all(started.map(stopMaster))
    await stopSshAgent(agentId)
    fs.rmSync(at.dir, { recursive: true, force: true })
  }
}

async function scannedKey(line: KeyLine, accepted: readonly KnownHostRow[]): Promise<SshScannedKey> {
  const { fingerprint } = await publicKeyInfo(`${line.type} ${line.key}`)
  const known = accepted.some(
    (row) => row.host === line.host && row.key_type === line.type && row.public_key === line.key,
  )
  return { line: `${line.host} ${line.type} ${line.key}`, host: line.host, key_type: line.type, fingerprint, known }
}

/**
 * Checks a host from this machine, never a sandbox: the host keys it offers, none trusted until
 * accepted, and a login with its key or password. A host without a login, or behind one, is not
 * contacted.
 */
export async function checkHost(alias: string): Promise<SshCheck> {
  const chain = sshChain(hostMap(await sshHostStore.list()), alias)
  const [target] = chain
  if (target === undefined) {
    throw new HttpError(404, `No ssh host ${alias}`)
  }
  const loginless = chain.find((host) => !hasLogin(host))
  if (loginless !== undefined) {
    const whose = loginless === target ? alias : `its jump host ${loginless.alias}`
    throw new HttpError(409, `Choose a key or a password for ${whose} before checking ${alias}`)
  }
  const key = target.key_id === null ? undefined : await sshKeys.get(target.key_id)
  const expected = knownName(target)
  const accepted = await sshKnownHosts.list()
  const pinned = accepted.some((row) => row.host.toLowerCase() === expected)
  const [probe, scanned] = await Promise.all([
    probeLogin(chain, key?.name ?? 'its key', pinned),
    chain.length === 1 ? keyscan(target.hostname, target.port) : Promise.resolve(null),
  ])
  const parsed = (scanned ?? probe.found).flatMap((line) => {
    const entry = line.startsWith('#') ? null : parseKeyLine(line)
    return entry?.host.toLowerCase() === expected ? [entry] : []
  })
  const keys = await Promise.all(parsed.map(async (line) => scannedKey(line, accepted)))
  return { alias, keys, login: probe.login }
}

/** Trusts host keys the user accepted, as known_hosts lines; returns what was stored. */
export async function acceptHostKeys(lines: readonly string[]): Promise<SshKnownHost[]> {
  const stored: SshKnownHost[] = []
  for (const text of lines) {
    const line = parseKeyLine(text)
    if (line === null) {
      throw new HttpError(400, 'Each entry must be a known_hosts line: host, key type and key')
    }
    const { fingerprint } = await publicKeyInfo(`${line.type} ${line.key}`).catch(() => {
      throw new HttpError(400, `The ${line.type} key for ${line.host} is not a valid public key`)
    })
    await sshKnownHosts.put({ host: line.host, key_type: line.type, public_key: line.key, fingerprint })
    stored.push({ host: line.host, key_type: line.type, fingerprint, accepted_at: new Date().toISOString() })
  }
  await sshChanged()
  return stored
}
