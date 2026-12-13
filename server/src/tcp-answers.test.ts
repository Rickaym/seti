import net, { type AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { metadataAnswers, tcpProbe } from './tcp-answers.js'

async function freePort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve()
    })
  })
  return port
}

describe('the cloud metadata probe', () => {
  afterEach(() => {
    process.env.SETI_TEST_METADATA = ''
  })

  it('tells an open port from a refused one', async () => {
    const server = net.createServer((socket) => socket.end())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const open = (server.address() as AddressInfo).port
    try {
      expect(await tcpProbe({ host: '127.0.0.1', port: open })).toBe('open')
      expect(await tcpProbe({ host: '127.0.0.1', port: await freePort() })).toBe('closed')
    } finally {
      server.close()
    }
  })

  it('asks only where an address opens or does not refuse in time', async () => {
    process.env.SETI_TEST_METADATA = `127.0.0.1:${String(await freePort())}`
    expect(await metadataAnswers()).toBe(false)
    process.env.SETI_TEST_METADATA = ''
    expect(await metadataAnswers()).toBe(false)
  })
})
