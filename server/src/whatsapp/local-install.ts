import { execFile } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { HttpError } from '../http.js'
import type { HostEntry } from '../mcp-host.js'
import { Proc } from '../proc.js'

const repo = 'whatsapp-mcp'
const bridge = 'whatsapp-bridge'
const client = 'whatsapp-mcp-server'
const launcher = '.local/bin/uv'
const port = 8080
const invalid = () => new HttpError(409, 'Check the local WhatsApp installation and its private bridge token file.')

/** Only the exact original user-scope launcher, with no overrides, can use this layout. */
export function supportsNativeWhatsApp(entry: HostEntry, home = os.homedir()) {
  const args = ['--directory', path.join(home, repo, client), 'run', 'main.py']
  return (
    entry.command === path.join(home, launcher) &&
    entry.cwd === null &&
    Object.keys(entry.env).length === 0 &&
    entry.args.length === args.length &&
    args.every((value, i) => entry.args[i] === value)
  )
}

const run = promisify(execFile)
async function getent(database: 'passwd' | 'group') {
  const { stdout } = await run('/usr/bin/getent', [database], {
    timeout: 1500,
    maxBuffer: 1024 * 1024,
    env: { LC_ALL: 'C' },
  })
  return stdout
}

function records(text: string, count: number) {
  const rows = text
    .trimEnd()
    .split('\n')
    .map((line) => line.split(':'))
  if (rows.some((row) => row.length !== count || !/^\d+$/u.test(row[2] ?? ''))) {
    throw invalid()
  }
  return rows
}

/** Primary group membership appears in passwd, supplementary membership in group. */
export function privateGroup(users: string, groups: string, uid: number, gid: number) {
  const id = String(gid)
  const people = records(users, 7)
  const owners = people.filter((row) => row[2] === String(uid) || row[3] === id)
  const owner = owners[0]
  if (owners.length !== 1 || owner?.[2] !== String(uid) || owner[3] !== id || (owner[0] ?? '') === '') {
    return false
  }
  const matchingGroups = records(groups, 4).filter((row) => row[2] === id || row[0] === owner[0])
  const group = matchingGroups[0]
  return (
    matchingGroups.length === 1 &&
    group?.[2] === id &&
    group[0] === owner[0] &&
    (group[3] === '' || group[3] === owner[0])
  )
}

async function verifiedGroup(lookup: typeof getent) {
  const uid = process.getuid?.()
  const gid = process.getgid?.()
  if (uid === undefined || gid === undefined) {
    throw invalid()
  }
  const [users, groups] = await Promise.all([lookup('passwd'), lookup('group')])
  if (!privateGroup(users, groups, uid, gid)) {
    throw invalid()
  }
  return gid
}

function validateLayout(home: string, verified?: number) {
  const storage = path.join(repo, bridge, 'store')
  let checkGroup = false
  const dirs = ['', '.local', '.local/bin', repo, path.join(repo, client), path.join(repo, bridge), storage]
  const files = [launcher, path.join(repo, client, 'main.py'), path.join(repo, bridge, bridge)]
  for (const relative of [...dirs, ...files]) {
    const stat = fs.lstatSync(path.join(home, relative))
    const expected = dirs.includes(relative) ? stat.isDirectory() : stat.isFile()
    if (!expected || stat.uid !== process.getuid?.() || (stat.mode & 0o002) !== 0) {
      throw invalid()
    }
    if ((stat.mode & 0o020) !== 0) {
      if (relative === storage || stat.gid !== process.getgid?.()) {
        throw invalid()
      }
      checkGroup ||= stat.gid !== verified
    }
  }
  return checkGroup
}

function privateToken(file: string) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  try {
    const stat = fs.fstatSync(fd)
    const real = fs.readlinkSync(`/proc/self/fd/${String(fd)}`)
    if (
      real !== file ||
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > 1026
    ) {
      throw invalid()
    }
    const bytes = Buffer.alloc(1027)
    const length = fs.readSync(fd, bytes)
    const token = bytes.toString('utf8', 0, length).replace(/\r?\n$/u, '')
    if (!/^[!-~]{16,1024}$/u.test(token)) {
      throw invalid()
    }
    return token
  } finally {
    fs.closeSync(fd)
  }
}

async function checkLayout(home: string, lookup: typeof getent) {
  if (validateLayout(home) && validateLayout(home, await verifiedGroup(lookup))) {
    throw invalid()
  }
}

/** Suggest the verified installation only. No account data or executable is opened. */
export async function installedClient(home = os.homedir()) {
  try {
    await checkLayout(home, getent)
    return {
      command: path.join(home, launcher),
      args: ['--directory', path.join(home, repo, client), 'run', 'main.py'],
    }
  } catch {
    return null
  }
}

export async function localToken(entry: HostEntry, home = os.homedir(), lookup = getent) {
  if (!supportsNativeWhatsApp(entry, home)) {
    return null
  }
  try {
    await checkLayout(home, lookup)
    return privateToken(path.join(home, repo, bridge, 'store/.bridge-token'))
  } catch {
    throw invalid()
  }
}

/** Find the accepted socket for this exact connection, including IPv4-mapped Go listeners. */
function peerInodes(proc: Proc, localPort: number) {
  const result = new Set<string>()
  const hex = (n: number) => n.toString(16).padStart(4, '0').toUpperCase()
  for (const table of ['tcp', 'tcp6']) {
    const ip = table === 'tcp' ? '0100007F' : '0000000000000000FFFF00000100007F'
    const text = proc.read('net', table) ?? ''
    for (const line of text.split('\n')) {
      const [, address, peer, state, , , , uid, , inode] = line.trim().split(/\s+/u)
      if (
        address === `${ip}:${hex(port)}` &&
        peer === `${ip}:${hex(localPort)}` &&
        state === '01' &&
        uid === String(process.getuid?.()) &&
        inode !== undefined &&
        inode !== '0'
      ) {
        result.add(inode)
      }
    }
  }
  return result
}

export function ownsPeer(localPort: number, proc = new Proc(), home = os.homedir()) {
  const inodes = peerInodes(proc, localPort)
  const directory = path.join(home, repo, bridge)
  const executable = path.join(directory, bridge)
  return (
    inodes.size === 1 &&
    proc
      .pids()
      .some(
        (pid) =>
          proc.link(pid, 'exe') === executable && proc.link(pid, 'cwd') === directory && proc.ownsSocket(pid, inodes),
      )
  )
}

type BridgeRequest =
  | { path: '/api/connection' | '/api/connection/reconnect'; body?: never }
  | { path: '/api/send' | '/api/react' | '/api/mark-read'; body: string }

async function send(socket: net.Socket, token: string, request: BridgeRequest, signal: AbortSignal) {
  return new Promise<Response>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        createConnection: () => socket,
        signal,
        path: request.path,
        method: request.path === '/api/connection' ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, Connection: 'close', 'Content-Type': 'application/json' },
      },
      (response) => {
        const status = response.statusCode ?? 502
        if (status !== 200) {
          response.destroy()
          resolve(new Response(null, { status: status >= 300 && status <= 599 ? status : 502 }))
          return
        }
        resolve(new Response(Readable.toWeb(response)))
      },
    )
    req.on('error', reject)
    req.end(request.body)
  })
}

/** Never reconnect between verification and sending. No HTTP bytes until the peer is known. */
export async function localRequest(token: string, request: BridgeRequest) {
  const signal = AbortSignal.timeout(5_000)
  const socket = net.createConnection({ host: '127.0.0.1', port })
  socket.on('error', () => socket.destroy())
  try {
    await once(socket, 'connect', { signal })
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!socket.destroyed && socket.localPort !== undefined && ownsPeer(socket.localPort)) {
        return await send(socket, token, request, signal)
      }
      await wait(25, undefined, { signal })
    }
    throw new HttpError(409, 'Could not verify the local WhatsApp bridge process. Check the bridge installation.')
  } catch (e) {
    socket.destroy()
    throw e
  }
}

export async function localConnection(token: string, reconnect: boolean) {
  return localRequest(token, { path: reconnect ? '/api/connection/reconnect' : '/api/connection' })
}
