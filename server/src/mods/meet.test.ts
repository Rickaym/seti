import { createHmac } from 'node:crypto'
import type { ChannelSecret } from '@seti/shared'
import { afterAll, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { modHost } from './bundled.js'

const app = createApp()
const { sendOk, sendRaw } = userApi(app)
afterAll(() => {
  modHost.stopAll()
})
it('reports signed meeting activity without transcript text and only stops meeting channels', async () => {
  await sendOk('PATCH', '/mods/meet', { enabled: true })
  const { channel, secret } = await sendOk<ChannelSecret>('POST', '/channels', {
    preset: 'meet.captions',
    name: 'Meet test',
  })
  const body = JSON.stringify({ kind: 'meeting.captions', message: 'private words' })
  const signature = createHmac('sha256', secret ?? '')
    .update(body)
    .digest('hex')
  const res = await app.request(channel.path, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', 'x-seti-signature': `sha256=${signature}` },
  })
  expect(res.status).toBe(200)
  const path = '/mods/meet/sessions'
  const sessions = await sendOk<{ id: string; last: string | null }[]>('GET', path)
  expect(sessions[0]?.id).toBe(channel.id)
  expect(sessions[0]?.last).toEqual(expect.any(String))
  expect(JSON.stringify(sessions)).not.toContain('private words')
  const other = await sendOk<ChannelSecret>('POST', '/channels', { preset: 'generic', name: 'Other' })
  expect((await sendRaw('DELETE', `${path}/${other.channel.id}`)).status).toBe(404)
  expect((await sendRaw('DELETE', `${path}/${channel.id}`, undefined, EA_AUTH)).status).toBe(403)
  await sendOk('DELETE', `${path}/${channel.id}`)
  expect(await sendOk('GET', path)).toEqual([])
})
