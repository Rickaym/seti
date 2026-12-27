import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { greets } from './ssh-master.js'

describe('whether a master serves its socket', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-greets-'))
  const socket = path.join(dir, 's')
  const servers: net.Server[] = []

  /** A socket where each connection gets what `answer` does with it. */
  async function listen(answer: (client: net.Socket) => void): Promise<void> {
    const server = net.createServer(answer)
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(socket, resolve))
  }

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(async (server) => new Promise((resolve) => server.close(resolve))))
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir)
  })

  it('takes a master that greets the connection', async () => {
    await listen((client) => client.write('hello'))
    expect(await greets(socket)).toBe(true)
  })

  it('refuses one that is exiting: its socket is there, but it closes the connection without a word', async () => {
    await listen((client) => client.end())
    expect(fs.existsSync(socket)).toBe(true)
    expect(await greets(socket)).toBe(false)
  })

  it('refuses a socket that is gone or that nothing listens on', async () => {
    expect(await greets(socket)).toBe(false)
    fs.writeFileSync(socket, '')
    expect(await greets(socket)).toBe(false)
  })
})
