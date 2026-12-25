import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { McpLogin, McpTokens } from '../mcp-oauth.js'
import { listGmailAttachments, saveGmailAttachment } from './download.js'
import { fakeGoogle, FAKE_TOKEN, fullMessage, MESSAGE_ID, googleError } from './test-google.js'

const login: McpLogin = {
  key: 'work|1',
  name: 'work',
  url: new URL('https://gmailmcp.googleapis.com/mcp/v1'),
  accessToken: FAKE_TOKEN,
  refreshToken: undefined,
  expiresAt: undefined,
  clientId: undefined,
  clientSecret: undefined,
  authorizationServer: undefined,
  metadataUrl: undefined,
}
const other = { ...login, name: 'private', key: 'private|2' }
const dirs: string[] = []
afterEach(() => {
  for (const root of dirs.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
const binary = Buffer.from([255, 0, 222, 127])
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-test-'))
  dirs.push(root)
  const files = path.join(root, 'files')
  fs.mkdirSync(files)
  const tokens: Pick<McpTokens, 'logins' | 'tokenFor'> = {
    logins: () => [other, login],
    tokenFor: async (url, allows) => {
      expect(url.host).toBe('gmailmcp.googleapis.com')
      expect(allows?.(other)).toBe(false)
      expect(allows?.(login)).toBe(true)
      return Promise.resolve(FAKE_TOKEN)
    },
  }
  const message = fullMessage({
    mimeType: 'multipart/mixed',
    parts: [
      { mimeType: 'text/plain', content: 'private message' },
      { mimeType: 'image/png', filename: '../safe.png', content: binary },
      { mimeType: 'application/pdf', filename: '../../Rapor.pdf', attachmentId: 'google-id' },
    ],
  })
  const parts = message.payload.parts as { body: { size: number } }[]
  const remote = parts[2]
  if (!remote) {
    throw new Error('Missing fixture part')
  }
  remote.body.size = binary.length
  const { fetcher, seen } = fakeGoogle((url) =>
    url.pathname.endsWith('/attachments/google-id')
      ? Response.json({ data: binary.toString('base64url') })
      : Response.json(message),
  )
  const access = { tokens, fetcher }
  const task = { id: 'test', root }
  const list = async () => listGmailAttachments('work', MESSAGE_ID, access)
  const save = async (id: string, recheck: () => Promise<void> = async () => Promise.resolve()) =>
    saveGmailAttachment(task, { server: 'work', messageId: MESSAGE_ID, id }, recheck, access)
  return { access, files, remote, list, save, seen }
}

it('lists metadata only, fetches the selected file and preserves existing downloads', async () => {
  const { list, save, files, seen } = setup()
  const entries = await list()
  expect(entries).toEqual([
    { id: expect.any(String) as unknown, name: 'safe.png', size: 4, type: 'image/png' },
    { id: expect.any(String) as unknown, name: 'Rapor.pdf', size: 4, type: 'application/pdf' },
  ])
  expect(seen).toHaveLength(1)
  const id = entries[1]?.id ?? ''
  const saved = await save(id)
  expect(saved.path).toBe('Downloads/Gmail/Rapor.pdf')
  expect(fs.readFileSync(path.join(files, saved.path))).toEqual(binary)
  expect(seen.at(-1)?.url).toBe(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${MESSAGE_ID}/attachments/google-id`,
  )
  expect((await save(id)).name).toBe('Rapor-2.pdf')
  const inline = await save(entries[0]?.id ?? '')
  expect(fs.readFileSync(path.join(files, inline.path))).toEqual(binary)
})

it('rejects ambiguous or missing logins, invalid messages and foreign attachment ids', async () => {
  const { access, save, seen } = setup()
  await expect(listGmailAttachments('missing', MESSAGE_ID, access)).rejects.toMatchObject({ status: 403 })
  await expect(listGmailAttachments('work', '../profile', access)).rejects.toThrow()
  expect(seen).toHaveLength(0)
  await expect(save('google-id')).rejects.toMatchObject({ status: 404 })
  access.tokens.logins = () => [login, login]
  await expect(listGmailAttachments('work', MESSAGE_ID, access)).rejects.toMatchObject({ status: 403 })
})

it('refuses symlink folders and a revoked grant before publishing', async () => {
  const { list, save, files } = setup()
  const id = (await list())[0]?.id ?? ''
  await expect(save(id, async () => Promise.reject(new Error('Revoked')))).rejects.toThrow('Revoked')
  expect(fs.readdirSync(files)).toEqual([])
  fs.symlinkSync(files, path.join(files, 'Downloads'))
  await expect(save(id)).rejects.toMatchObject({ status: 409 })
  expect(fs.readdirSync(files)).toEqual(['Downloads'])
})

it('rejects oversized or incomplete attachment data and sanitizes provider errors', async () => {
  const { access, remote, list, save, seen } = setup()
  remote.body.size = 26 * 1024 * 1024
  await expect(save((await list())[1]?.id ?? '')).rejects.toMatchObject({ status: 413 })
  expect(seen).toHaveLength(2)
  remote.body.size = 5
  await expect(save((await list())[1]?.id ?? '')).rejects.toMatchObject({ status: 502 })
  access.fetcher = fakeGoogle(() => googleError(403, 'insufficientPermissions')).fetcher
  await expect(list()).rejects.toMatchObject({ status: 502 })
})

it('stops if the selected account disconnects while saving', async () => {
  const { access, list, save, files } = setup()
  const id = (await list())[1]?.id ?? ''
  await expect(
    save(id, async () => {
      access.tokens.logins = () => [other]
      return Promise.resolve()
    }),
  ).rejects.toMatchObject({ status: 403 })
  expect(fs.readdirSync(files)).toEqual([])
})

it('rejects a replacement sign-in under the same server key', async () => {
  const { access, list, save, files } = setup()
  const id = (await list())[1]?.id ?? ''
  await expect(
    save(id, async () => {
      access.tokens.logins = () => [{ ...login, accessToken: 'replaced' }]
      return Promise.resolve()
    }),
  ).rejects.toMatchObject({ status: 403 })
  expect(fs.readdirSync(files)).toEqual([])
})

it('cleans up a staged download when access changes during writing', async () => {
  const { list, save, files } = setup()
  const id = (await list())[0]?.id ?? ''
  let count = 0
  await expect(
    save(id, async () => {
      count += 1
      if (count === 2) {
        throw new Error('Revoked')
      }
      return Promise.resolve()
    }),
  ).rejects.toMatchObject({ status: 409 })
  expect(count).toBe(2)
  expect(fs.readdirSync(path.join(files, 'Downloads', 'Gmail'))).toEqual([])
})
