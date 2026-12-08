import fs from 'node:fs'
import net from 'node:net'
import { publishedPorts } from './daemon-policy.js'

/** The file names in the sandbox's run folder: the bridge's socket and the helper that uses it. */
export const PORTS_SOCKET = 'docker-ports.sock'
export const PORTS_HELPER = 'docker-ports.cjs'

const LINE_MAX = 64
const POLL_MS = 2000

/**
 * The helper a sandbox runs beside the agent: it listens on 127.0.0.1 inside the sandbox for each
 * port the agent's containers publish, and hands each connection to the bridge's socket.
 */
export const portsHelper = (socket: string) => `'use strict'
const net = require('node:net')
const SOCKET = ${JSON.stringify(socket)}
const servers = new Map()
function ask() {
  return new Promise((resolve) => {
    const c = net.connect(SOCKET)
    let text = ''
    c.on('data', (d) => { text += d })
    c.on('end', () => resolve(text))
    c.on('error', () => resolve(''))
    c.end('PORTS\\n')
  })
}
function bridge(port) {
  return (client) => {
    const up = net.connect(SOCKET)
    let head = Buffer.alloc(0)
    const first = (data) => {
      head = Buffer.concat([head, data])
      const end = head.indexOf(10)
      if (end < 0) return
      up.removeListener('data', first)
      if (head.subarray(0, end).toString() !== 'OK') { client.destroy(); up.destroy(); return }
      client.write(head.subarray(end + 1))
      client.pipe(up)
      up.pipe(client)
    }
    up.on('data', first)
    up.on('error', () => client.destroy())
    client.on('error', () => up.destroy())
    up.write('CONNECT ' + port + '\\n')
  }
}
async function poll() {
  let ports = []
  try { ports = JSON.parse(await ask()) } catch {}
  for (const port of ports) {
    if (port >= 1024 && !servers.has(port)) {
      const server = net.createServer(bridge(port))
      server.on('error', () => servers.delete(port))
      server.listen(port, '127.0.0.1')
      servers.set(port, server)
    }
  }
  for (const [port, server] of servers) {
    if (!ports.includes(port)) { server.close(); servers.delete(port) }
  }
}
poll()
setInterval(poll, ${String(POLL_MS)})
`

async function firstLine(socket: net.Socket): Promise<string | null> {
  return new Promise((resolve) => {
    let text = ''
    const onData = (data: Buffer) => {
      text += data.toString('latin1')
      const end = text.indexOf('\n')
      if (end >= 0 || text.length > LINE_MAX) {
        socket.removeListener('data', onData)
        socket.pause()
        const rest = end >= 0 ? text.slice(end + 1) : ''
        if (rest !== '') {
          socket.unshift(Buffer.from(rest, 'latin1'))
        }
        resolve(end >= 0 ? text.slice(0, end) : null)
      }
    }
    socket.on('data', onData)
    socket.on('error', () => {
      resolve(null)
    })
  })
}

/** Connects a sandbox to a port only one of the agent's own running containers publishes. */
async function serve(socket: net.Socket, taskId: string, daemon: string): Promise<void> {
  const line = await firstLine(socket)
  const ports = await publishedPorts(taskId, daemon).catch((): number[] => [])
  if (line === 'PORTS') {
    socket.end(JSON.stringify(ports))
    return
  }
  const port = Number(/^CONNECT (\d{1,5})$/.exec(line ?? '')?.[1] ?? Number.NaN)
  if (!ports.includes(port)) {
    socket.end('NO\n')
    return
  }
  const upstream = net.connect({ host: '127.0.0.1', port }, () => {
    socket.write('OK\n')
    socket.pipe(upstream)
    upstream.pipe(socket)
    socket.resume()
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
  socket.on('close', () => upstream.destroy())
}

export interface PortsBridge {
  close: () => void
}

/** The host side of the port bridge for one agent, on `socketPath` in its sandbox's run folder. */
export async function startPortsBridge(socketPath: string, taskId: string, daemon: string): Promise<PortsBridge> {
  fs.rmSync(socketPath, { force: true })
  const open = new Set<net.Socket>()
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    open.add(socket)
    socket.on('close', () => open.delete(socket))
    void serve(socket, taskId, daemon)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      fs.chmodSync(socketPath, 0o600)
      resolve()
    })
  })
  return {
    close: () => {
      server.close()
      for (const socket of open) {
        socket.destroy()
      }
      fs.rmSync(socketPath, { force: true })
    },
  }
}
