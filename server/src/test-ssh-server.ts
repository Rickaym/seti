import { execFileSync, spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import fs from 'node:fs'
import net, { type AddressInfo } from 'node:net'
import path from 'node:path'
import { Server, utils, type Connection, type ServerChannel } from 'ssh2'
import { expect, it } from 'vitest'
import { findBinary } from './binaries.js'

/**
 * Whether this host can run the masters' sandboxes and the fake server's sftp. CI must: there a
 * suite that would skip fails instead, so a runner without user namespaces cannot pass quietly.
 */
export function sshSandboxes(): boolean {
  let available: boolean
  try {
    findBinary('socat')
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    available = fs.existsSync('/usr/lib/openssh/sftp-server')
  } catch {
    available = false
  }
  it('runs its sandbox tests wherever CI runs them', () => {
    expect(available || process.env.CI === undefined).toBe(true)
  })
  return available
}

/** One login attempt the fake server saw: its method, and whether it carried the password. */
export interface Attempt {
  method: string
  password: boolean
}

/** How the fake server treats a login: takes the password, refuses it, or hangs up on it. */
type Mode = 'accept' | 'refuse' | 'hang-up'

/** Runs a command or the real sftp-server for a session channel, ending it with the exit code. */
function run(channel: ServerChannel, program: string, args: string[]): void {
  const child = spawn(program, args, { stdio: 'pipe' })
  channel.pipe(child.stdin)
  child.stdout.pipe(channel, { end: false })
  child.stderr.pipe(channel.stderr, { end: false })
  child.on('close', (code) => {
    channel.exit(code ?? 1)
    channel.end()
  })
}

/** The fake server's host key, made once per name, and its known_hosts line at `port`. */
export function hostKey(dir: string, name: string): { file: string; line: (port: number, host?: string) => string } {
  const file = path.join(dir, name)
  if (!fs.existsSync(file)) {
    execFileSync(findBinary('ssh-keygen'), ['-q', '-t', 'ed25519', '-N', '', '-f', file])
  }
  const [type, key] = fs.readFileSync(`${file}.pub`, 'utf8').split(' ')
  return { file, line: (port, host = '127.0.0.1') => `[${host}]:${String(port)} ${type ?? ''} ${key ?? ''}` }
}

/**
 * How a managed gateway may differ from OpenSSH: it ends the whole connection when a session
 * ends, refuses every session after the first on a connection, or ends a connection idle so long.
 */
export interface Gateway {
  closeAfterSession?: boolean
  stallOnReuse?: boolean
  oneSession?: boolean
  idleMs?: number
  /** Refuses every forward, as gateways that serve only sftp do. */
  noForwards?: boolean
  /** Ends the connection as session `dropAtSession + 1` opens, as a gateway with a budget does. */
  dropAtSession?: number
  /** Ends the connection as a session opens, at random, as a hostile server may. */
  randomDrops?: boolean
}

function serve(client: Connection, gateway: Gateway): void {
  let sessions = 0
  let active = 0
  let idle: NodeJS.Timeout | null = null
  const rest = () => {
    if (idle !== null) {
      clearTimeout(idle)
    }
    if (gateway.idleMs !== undefined && active === 0) {
      idle = setTimeout(() => client.end(), gateway.idleMs)
    }
  }
  rest()
  client.on('close', () => {
    if (idle !== null) {
      clearTimeout(idle)
    }
  })
  client.on('tcpip', (accept, refuse, info) => {
    if (gateway.noForwards === true) {
      refuse()
      return
    }
    const channel = accept()
    const socket = net.connect(info.destPort, info.destIP)
    channel.pipe(socket).pipe(channel)
    socket.on('error', () => channel.end())
  })
  client.on('session', (accept, reject) => {
    if (gateway.oneSession === true && sessions > 0) {
      reject()
      return
    }
    const spent = gateway.dropAtSession !== undefined && sessions >= gateway.dropAtSession
    if (spent || (gateway.randomDrops === true && randomInt(2) === 0)) {
      client.end()
      return
    }
    sessions += 1
    active += 1
    rest()
    const session = accept()
    if (gateway.stallOnReuse === true && sessions > 1) {
      session.on('subsystem', (open) => {
        open()
      })
      return
    }
    session.on('close', () => {
      active -= 1
      rest()
      if (gateway.closeAfterSession === true) {
        client.end()
      }
    })
    session.on('exec', (open, _reject, info) => {
      run(open(), '/bin/sh', ['-c', info.command])
    })
    session.on('subsystem', (open, refuse, info) => {
      if (info.name === 'sftp') {
        run(open(), '/usr/lib/openssh/sftp-server', [])
      } else {
        refuse()
      }
    })
  })
}

/**
 * An ssh server on loopback that offers only password logins, runs commands here and serves
 * sftp; it takes `password`, refuses every password, or hangs up once one arrives.
 */
export async function passwordServer(
  dir: string,
  name: string,
  password: string,
  at: { port?: number; mode?: Mode; keys?: readonly string[]; banner?: string; gateway?: Gateway } = {},
) {
  const mode = at.mode ?? 'accept'
  const keys = (at.keys ?? []).flatMap((key) => {
    const parsed = utils.parseKey(key)
    return parsed instanceof Error ? [] : [parsed]
  })
  const attempts: Attempt[] = []
  let logins = 0
  const clients = new Set<{ end: () => unknown }>()
  const config = {
    hostKeys: [fs.readFileSync(hostKey(dir, name).file)],
    ...(at.banner === undefined ? {} : { banner: at.banner }),
  }
  const server = new Server(config, (client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      const given = ctx.method === 'password' ? ctx.password : ''
      attempts.push({ method: ctx.method, password: given.includes(password) })
      if (ctx.method === 'publickey') {
        const key = keys.find((entry) => entry.getPublicSSH().equals(ctx.key.data))
        const signed =
          ctx.signature === undefined || key?.verify(ctx.blob ?? Buffer.alloc(0), ctx.signature, ctx.hashAlgo)
        if (key !== undefined && signed === true) {
          ctx.accept()
          return
        }
        ctx.reject(keys.length > 0 ? ['publickey'] : ['password'])
        return
      }
      if (ctx.method === 'password' && mode === 'hang-up') {
        client.end()
      } else if (ctx.method === 'password' && given === password && mode === 'accept') {
        ctx.accept()
      } else {
        ctx.reject(keys.length > 0 ? ['publickey'] : ['password'])
      }
    })
    client.on('ready', () => {
      logins += 1
      serve(client, at.gateway ?? {})
    })
  })
  await new Promise<void>((resolve) => server.listen(at.port ?? 0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    attempts,
    /** The password attempts it saw. */
    sent: () => attempts.filter((attempt) => attempt.method === 'password').length,
    /** The logins it took. */
    logins: () => logins,
    stop: async () => {
      const closed = new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
      })
      for (const client of clients) {
        client.end()
      }
      await closed
    },
  }
}

/** A port that takes connections and closes them at once, counting them. */
export async function hangUpServer(): Promise<{ port: number; connections: () => number; stop: () => void }> {
  let count = 0
  const server = net.createServer((socket) => {
    count += 1
    socket.destroy()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, connections: () => count, stop: () => server.close() }
}

/** The pids under `pid`, depth first. */
export function descendants(pid = process.pid): number[] {
  let children: number[] = []
  try {
    children = fs
      .readFileSync(`/proc/${String(pid)}/task/${String(pid)}/children`, 'utf8')
      .split(/\s+/)
      .filter((child) => child !== '')
      .map(Number)
  } catch {
    return []
  }
  return children.flatMap((child) => [child, ...descendants(child)])
}

const readOr = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/**
 * What this process's children show anyone with the host's /proc: their command lines,
 * environments, and the askpass file inside each one's own root.
 */
export function ownProcessText(): string {
  return descendants()
    .map((pid) =>
      ['cmdline', 'environ', 'root/run/seti-askpass/password']
        .map((what) => readOr(`/proc/${String(pid)}/${what}`))
        .join('\n'),
    )
    .join('\n')
}
