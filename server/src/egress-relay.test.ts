import { PassThrough } from 'node:stream'
import { expect, it } from 'vitest'
import { terminateTls } from './egress-relay.js'

it('identifies local certificate failure without exposing signer details', async () => {
  const socket = new PassThrough()
  let response = ''
  socket.on('data', (data: Buffer) => {
    response += data.toString()
  })
  const result = await terminateTls({ host: 'metrics.example.com', port: 443 }, socket, Buffer.alloc(0), {
    publicDir: '/test',
    browserDb: null,
    systemBundle: null,
    covers: () => true,
    cover: async () => Promise.resolve(false),
    contextFor: async () => Promise.reject(new Error('private signer details')),
  })
  expect(result).toBeNull()
  expect(response).toContain('502 Bad Gateway')
  expect(response).toContain('could not issue a TLS certificate for metrics.example.com')
  expect(response).toContain('did not reach the upstream server')
  expect(response).not.toContain('private signer details')
})
