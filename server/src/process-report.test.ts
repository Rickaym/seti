import { once } from 'node:events'
import net from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { skipReportNetwork } from './process-report.js'

interface Report {
  header: { glibcVersionRuntime?: string; networkInterfaces?: unknown }
  libuv: { type: string; localEndpoint?: { host?: string; ip4?: string } | null }[]
}

const exclude = (on: boolean) => {
  Object.assign(process.report, { excludeNetwork: on })
}

afterEach(() => {
  exclude(false)
})

it('reports open sockets by address, without a DNS lookup, and still names the C library', async () => {
  const server = net.createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const full = process.report.getReport() as unknown as Report
    skipReportNetwork()
    const light = process.report.getReport() as unknown as Report

    const sockets = light.libuv.flatMap((handle) => (handle.type === 'tcp' ? (handle.localEndpoint ?? []) : []))
    expect(sockets.length).toBeGreaterThan(0)
    expect(sockets.every((socket) => socket.host === undefined || socket.host === socket.ip4)).toBe(true)
    expect(light.header.networkInterfaces).toBeUndefined()
    expect(light.header.glibcVersionRuntime).toBe(full.header.glibcVersionRuntime)
  } finally {
    server.close()
  }
})
