import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { closeWake, listenWake, WAKE_CONNECTIONS, wakeName } from './ssh-master-wake.js'

describe('a wake socket', () => {
  it("holds at most a few waiting uses, so an agent cannot use up the node's file descriptors", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-wake-'))
    const latch: { release: () => void } = { release: () => undefined }
    const held = new Promise<void>((resolve) => {
      latch.release = resolve
    })
    const server = listenWake(dir, 'files', async () => {
      await held
      return false
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    const closedEarly: boolean[] = []
    const sockets = Array.from({ length: 40 }, () => {
      const socket = net.connect(path.join(dir, wakeName('files')))
      const at = closedEarly.length
      closedEarly.push(false)
      socket.on('close', () => {
        closedEarly[at] = true
      })
      socket.on('error', () => undefined)
      return socket
    })
    await new Promise((resolve) => setTimeout(resolve, 500))
    const open = await new Promise<number>((resolve) => {
      server?.getConnections((_e, count) => {
        resolve(count)
      })
    })
    expect(open).toBeLessThanOrEqual(WAKE_CONNECTIONS)
    expect(closedEarly.filter(Boolean).length).toBeGreaterThanOrEqual(40 - WAKE_CONNECTIONS)
    latch.release()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(closedEarly.every(Boolean)).toBe(true)
    for (const socket of sockets) {
      socket.destroy()
    }
    if (server !== null) {
      closeWake(server, dir, 'files')
    }
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
