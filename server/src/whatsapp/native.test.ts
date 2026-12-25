import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as host from '../mcp-host.js'
import * as local from './local-install.js'
import { callWhatsApp, supportsNativeWhatsApp, whatsappTools } from './native.js'

const jid = '12025550123@s.whatsapp.net'
const group = '12025550124@g.us'
let home: string
let store: string
const fakeToken = 'synthetic-bridge-key'
const entry = () => ({
  name: 'wa',
  command: path.join(home, '.local/bin/uv'),
  args: ['--directory', path.join(home, 'whatsapp-mcp/whatsapp-mcp-server'), 'run', 'main.py'],
  cwd: null,
  env: {},
})
const call = async (tool: string, args: Record<string, unknown> = {}) => callWhatsApp(tool, args, 'wa')

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-native-'))
  store = path.join(home, 'whatsapp-mcp/whatsapp-bridge/store')
  fs.mkdirSync(store, { recursive: true })
  const db = new DatabaseSync(path.join(store, 'messages.db'))
  db.exec(`CREATE TABLE chats (jid TEXT PRIMARY KEY, name TEXT, last_message_time TEXT, last_read_time TEXT);
  CREATE TABLE messages (id TEXT,chat_jid TEXT,sender TEXT,content TEXT,timestamp TEXT,is_from_me BOOLEAN,media_type TEXT,filename TEXT,quoted_message_id TEXT,deleted_at TEXT);
  INSERT INTO chats VALUES ('${jid}','Ada','2025-01-02','2025-01-02'),('${group}','Team','2025-01-03',NULL);
  INSERT INTO messages VALUES
    ('msg1','${jid}','12025550123','hello','2025-01-01',0,'','','',NULL),
    ('msg2','${jid}','12025550123','match','2025-01-02',0,'','','msg1',NULL),
    ('msg3','${group}','12025550123','elsewhere','2025-01-03',0,'','','',NULL),
    ('msg4','${jid}','12025550123','gone','2025-01-04',0,'','','','2025-01-05');`)
  db.close()
  vi.spyOn(os, 'homedir').mockReturnValue(home)
  vi.spyOn(host, 'hostedEntries').mockResolvedValue([entry()])
  vi.spyOn(local, 'localToken').mockResolvedValue(fakeToken)
  vi.spyOn(local, 'localRequest').mockRejectedValue(new Error('unexpected bridge access'))
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(home, { recursive: true, force: true })
})

describe('native WhatsApp host transport', () => {
  it('only accepts the exact pinned local launcher and a still-current binding', async () => {
    expect(supportsNativeWhatsApp(entry())).toBe(true)
    expect(supportsNativeWhatsApp({ ...entry(), env: { TOKEN: 'other' } })).toBe(false)
    vi.mocked(host.hostedEntries).mockResolvedValueOnce([entry()]).mockResolvedValue([])
    expect(await call('list_messages')).toMatchObject({ isError: true })
    expect(await call('send_message', { recipient: jid, message: 'hello' })).toMatchObject({ isError: true })
    expect(local.localRequest).not.toHaveBeenCalled()
  })
  it('reads with bounded context inside the selected chat and hides deleted messages', async () => {
    const result = await call('list_messages', { query: 'match', chat_jid: jid })
    expect(result.isError).toBeUndefined()
    const text = JSON.stringify(result.content)
    expect(text).toContain('hello')
    expect(text).toContain('match')
    expect(text).not.toMatch(/elsewhere|gone|bridge-key/u)
    const chat = await call('get_chat', { chat_jid: jid })
    expect(chat.content[0]).toHaveProperty('text', expect.stringContaining('"unread":false'))
    expect(local.localRequest).not.toHaveBeenCalled()
  })
  it('uses the optional contact store for linked ids and never returns unrelated columns', async () => {
    const db = new DatabaseSync(path.join(store, 'whatsapp.db'))
    db.exec(`CREATE TABLE whatsmeow_lid_map (pn TEXT,lid TEXT);
      CREATE TABLE whatsmeow_contacts(their_jid TEXT,full_name TEXT,push_name TEXT,first_name TEXT,business_name TEXT,private TEXT);
      INSERT INTO whatsmeow_contacts VALUES('12025550123@s.whatsapp.net','Ada Lovelace','','','','internal');
      INSERT INTO whatsmeow_lid_map VALUES('12025550123','87654321');`)
    db.close()
    const result = await call('get_contact', { identifier: '87654321@lid' })
    expect(JSON.stringify(result.content)).toContain('Ada')
    const search = await call('search_contacts', { query: 'Lovelace' })
    expect(JSON.stringify(search.content)).toContain('Ada Lovelace')
    expect(JSON.stringify(search.content)).not.toContain('internal')
    const chats = await call('get_contact_chats', { jid: '87654321@lid' })
    expect(JSON.stringify(chats.content)).toContain('Team')
    const latest = await call('get_last_interaction', { jid: '87654321@lid' })
    expect(JSON.stringify(latest.content)).toContain('elsewhere')
  })

  it('paginates chats without exposing previews and scopes message context by chat', async () => {
    const chats = await call('list_chats', { limit: 1, include_last_message: false })
    expect(JSON.stringify(chats.content)).toContain('Team')
    expect(JSON.stringify(chats.content)).not.toMatch(/Ada|elsewhere/u)
    const chat = await call('get_direct_chat_by_contact', { sender_phone_number: '12025550123' })
    expect(JSON.stringify(chat.content)).toContain('Ada')
    const context = await call('get_message_context', { message_id: 'msg2' })
    expect(JSON.stringify(context.content)).toContain('hello')
    expect(JSON.stringify(context.content)).not.toMatch(/elsewhere|gone/u)
  })

  it('rejects links, arbitrary reads and hidden outbound fields', async () => {
    fs.symlinkSync('messages.db', path.join(store, 'whatsapp.db'))
    expect(await call('list_chats')).toMatchObject({ isError: true })
    expect(await call('list_messages', { path: 'other' })).toMatchObject({ isError: true })
    expect(await call('send_message', { recipient: jid, message: 'hi', media_path: 'elsewhere' })).toMatchObject({
      isError: true,
    })
    expect(await call('constructor')).toMatchObject({ isError: true })
    expect(local.localRequest).not.toHaveBeenCalled()
    expect(whatsappTools).toHaveLength(12)
    expect(whatsappTools.every((tool) => tool.inputSchema.additionalProperties === false)).toBe(true)
  })
  it('uses the pinned bridge once and only returns confirmed success', async () => {
    vi.mocked(local.localRequest)
      .mockResolvedValueOnce(Response.json({ success: true, message: fakeToken }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
    const result = await call('send_message', { recipient: jid, message: 'hello' })
    expect(result.content[0]).toHaveProperty('text', expect.stringContaining('"success":true'))
    expect(JSON.stringify(result)).not.toContain(fakeToken)
    expect(local.localRequest).toHaveBeenCalledWith(fakeToken, expect.objectContaining({ path: '/api/send' }))
    expect((await call('send_reaction', { recipient: jid, message_id: 'msg2', emoji: '' })).isError).toBeUndefined()
    expect(await call('mark_messages_read', { chat_jid: jid, message_ids: ['msg2'] })).toMatchObject({ isError: true })
    expect(local.localRequest).toHaveBeenCalledTimes(3)
  })
})
