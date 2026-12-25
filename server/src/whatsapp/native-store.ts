import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'

/** Only this worker receives these host-selected paths. Tool arguments are SQL values only. */
function openStore(home: string, name: 'messages.db' | 'whatsapp.db') {
  const file = path.join(home, 'whatsapp-mcp', 'whatsapp-bridge', 'store', name)
  if (fs.realpathSync(path.dirname(file)) !== path.dirname(file)) {
    throw new Error('Invalid store')
  }
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const stat = fs.lstatSync(file + suffix, { throwIfNoEntry: false })
    if (stat === undefined) {
      if (suffix === '' && name === 'whatsapp.db') {
        return null
      }
      if (suffix === '') {
        throw new Error('Missing messages')
      }
    } else if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o022) !== 0) {
      throw new Error('Untrusted store')
    }
  }
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false, timeout: 250 })
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN')
  return db
}

type Row = Record<string, SQLOutputValue>
interface Args {
  query?: string
  sender_phone_number?: string
  chat_jid?: string
  jid?: string
  message_id?: string
  include_context?: boolean
  context_before?: number
  context_after?: number
  after?: number | string
  before?: number | string
  sort_by?: string
  include_last_message?: boolean
  limit?: number
  page?: number
  identifier?: string
  phone?: string
  phone_number?: string
}
const { home, tool, args } = workerData as { home: string; tool: string; args: Args }
const messages = openStore(home, 'messages.db')
if (!messages) {
  throw new Error('No message store')
}
const db = messages
const contacts = openStore(home, 'whatsapp.db')
const contactTable = contacts
  ?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='whatsmeow_contacts'")
  .get()
const lidTable = contacts?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='whatsmeow_lid_map'").get()
const hasRead = db.prepare("SELECT 1 FROM pragma_table_info('chats') WHERE name='last_read_time'").get()
const hasQuote = db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='quoted_message_id'").get()
const hasDeleted = db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='deleted_at'").get()
const alive = hasDeleted ? 'deleted_at IS NULL' : '1'
const contactName = "COALESCE(NULLIF(full_name,''),NULLIF(push_name,''),NULLIF(first_name,''),business_name)"
const numberOf = (jid: string) => jid.split('@')[0] ?? ''
const full = (id: string) => (id.includes('@') ? id : `${id}@s.whatsapp.net`)
function aliases(value: string) {
  const bare = numberOf(value)
  const map = lidTable
    ? contacts?.prepare('SELECT lid,pn FROM whatsmeow_lid_map WHERE pn=? OR lid=? LIMIT 1').get(bare, bare)
    : undefined
  const pn = String(map?.pn ?? bare)
  const lid = String(map?.lid ?? bare)
  return [pn, `${pn}@s.whatsapp.net`, lid, `${lid}@lid`]
}

const namesById = new Map<string, string>()
function nameOf(id: string) {
  const name = namesById.get(id) ?? lookupName(id)
  namesById.set(id, name)
  return name
}

function lookupName(id: string) {
  if (id.endsWith('@g.us')) {
    return String(db.prepare('SELECT name FROM chats WHERE jid=?').get(id)?.name ?? id)
  }
  const names = aliases(id)
  const chat = db
    .prepare("SELECT name FROM chats WHERE jid IN (?,?,?,?) AND name<>'' AND name<>jid ORDER BY jid=? DESC LIMIT 1")
    .get(...names, id)
  if (typeof chat?.name === 'string') {
    return chat.name
  }
  const record = contactTable
    ? contacts
        ?.prepare(`SELECT ${contactName} AS name FROM whatsmeow_contacts WHERE their_jid IN (?,?,?,?) LIMIT 1`)
        .get(...names)
    : undefined
  return String(record?.name ?? numberOf(id))
}

function contact() {
  const identifier = (args.identifier ?? args.phone_number ?? args.phone ?? '').trim()
  const digits = identifier.replace(/\D/gu, '')
  let jid = identifier.includes('@') ? identifier : full(digits)
  if (
    !identifier.includes('@') &&
    !db.prepare('SELECT 1 FROM chats WHERE jid=?').get(jid) &&
    db.prepare('SELECT 1 FROM chats WHERE jid=?').get(`${digits}@lid`)
  ) {
    jid = `${digits}@lid`
  }
  const name = nameOf(jid)
  const lid = jid.endsWith('@lid')
  return {
    identifier,
    jid,
    phone_number: lid ? null : numberOf(jid),
    lid: lid ? numberOf(jid) : null,
    name,
    display_name: name,
    is_lid: lid,
    resolved: name !== numberOf(jid),
  }
}

function search() {
  const query = args.query ?? ''
  const rows = db
    .prepare('SELECT jid,name FROM chats WHERE instr(lower(name),lower(?)) OR instr(jid,?) LIMIT 50')
    .all(query, query)
  if (contactTable && contacts) {
    rows.push(
      ...contacts
        .prepare(
          `SELECT their_jid AS jid,${contactName} AS name FROM whatsmeow_contacts
    WHERE instr(lower(coalesce(full_name,'') || ' ' || coalesce(push_name,'') || ' ' || coalesce(first_name,'') || ' ' || coalesce(business_name,'')),lower(?)) OR instr(their_jid,?) LIMIT 50`,
        )
        .all(query, query),
    )
  }
  return [...new Map(rows.map(({ jid, name }) => [jid, { jid, name, phone_number: numberOf(String(jid)) }])).values()]
}

function chats() {
  const { limit = 1, page = 0 } = args
  const where = ['(c.last_message_time IS NOT NULL OR EXISTS (SELECT 1 FROM messages WHERE chat_jid=c.jid))']
  const params: string[] = []
  const id = args.chat_jid ?? args.sender_phone_number
  if (typeof id === 'string') {
    where.push('c.jid=?')
    params.push(full(id))
  }
  if (typeof args.query === 'string') {
    where.push('(instr(lower(c.name),lower(?)) OR instr(c.jid,?))')
    params.push(args.query, args.query)
  }
  if (typeof args.jid === 'string') {
    where.push('(c.jid=? OR EXISTS (SELECT 1 FROM messages WHERE chat_jid=c.jid AND sender IN (?,?,?,?)))')
    params.push(full(args.jid), ...aliases(args.jid))
  }
  const order = args.sort_by === 'name' ? 'c.name COLLATE NOCASE' : 'c.last_message_time DESC'
  const rows = db
    .prepare(
      `SELECT c.jid,c.name,c.last_message_time,${hasRead ? 'c.last_read_time' : 'NULL'} AS last_read_time,
  m.is_from_me AS last_is_from_me,${args.include_last_message === false ? 'NULL' : 'm.content'} AS last_message,
  ${args.include_last_message === false ? 'NULL' : 'm.sender'} AS last_sender FROM chats c LEFT JOIN messages m
  ON m.rowid=(SELECT rowid FROM messages WHERE chat_jid=c.jid AND ${alive} ORDER BY timestamp DESC,rowid DESC LIMIT 1)
  WHERE ${where.join(' AND ')} ORDER BY ${order},c.jid LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, page * limit)
  return rows.map((row) => {
    const jid = String(row.jid)
    const incoming = row.last_is_from_me === 0
    return {
      ...row,
      name: row.name === '' ? nameOf(jid) : (row.name ?? nameOf(jid)),
      is_group: jid.endsWith('@g.us'),
      last_is_from_me: row.last_is_from_me === null ? null : !incoming,
      unread:
        incoming &&
        row.last_message_time !== null &&
        (row.last_read_time === null ||
          Date.parse(String(row.last_message_time)) > Date.parse(String(row.last_read_time))),
    }
  })
}

const select = `SELECT m.id,m.chat_jid,c.name AS chat_name,m.timestamp,m.sender AS sender_jid,m.content,m.is_from_me,
m.media_type,CASE WHEN m.media_type='reaction' THEN m.filename END AS reaction_to_message_id,
${hasQuote ? 'm.quoted_message_id' : 'NULL'} AS quoted_message_id FROM messages m JOIN chats c ON m.chat_jid=c.jid WHERE ${alive}`

function format(row: Row) {
  const sender = String(row.sender_jid)
  const phone = numberOf(sender)
  const name = row.is_from_me === 1 ? 'Me' : nameOf(sender)
  const display = name === phone || name === 'Me' ? name : `${name} (${phone})`
  return {
    ...row,
    is_from_me: Boolean(row.is_from_me),
    sender_phone: phone,
    sender_name: name === phone ? null : name,
    sender_display: display,
  }
}

function around(row: Row, before: number, after: number) {
  const nearby = (past: boolean, count: number) => {
    if (count === 0) {
      return []
    }
    const order = past ? 'DESC' : 'ASC'
    const result = db
      .prepare(
        `${select} AND m.chat_jid=? AND (m.timestamp,m.id) ${past ? '<' : '>'} (?,?)
      ORDER BY m.timestamp ${order},m.id ${order} LIMIT ?`,
      )
      .all(String(row.chat_jid), String(row.timestamp), String(row.id), count)
    return past ? result.reverse() : result
  }
  return { before: nearby(true, before), after: nearby(false, after) }
}

function context() {
  const rows = db.prepare(`${select} AND m.id=? LIMIT 2`).all(args.message_id ?? '')
  const [row] = rows
  if (rows.length !== 1 || !row) {
    throw new Error('Unknown or ambiguous message')
  }
  const { before, after } = around(row, Number(args.before), Number(args.after))
  return { message: format(row), before: before.map(format), after: after.map(format) }
}

function filtered() {
  const where = [select]
  const params: string[] = []
  if (typeof args.query === 'string') {
    where.push('instr(lower(m.content),lower(?))')
    params.push(args.query)
  }
  if (typeof args.chat_jid === 'string') {
    where.push('m.chat_jid=?')
    params.push(full(args.chat_jid))
  }
  if (typeof args.sender_phone_number === 'string') {
    where.push('m.sender IN (?,?,?,?)')
    params.push(...aliases(args.sender_phone_number))
  }
  if (typeof args.jid === 'string') {
    where.push('(m.chat_jid=? OR m.sender IN (?,?,?,?))')
    params.push(full(args.jid), ...aliases(args.jid))
  }
  if (typeof args.after === 'string') {
    where.push('julianday(m.timestamp)>julianday(?)')
    params.push(args.after)
  }
  if (typeof args.before === 'string') {
    where.push('julianday(m.timestamp)<julianday(?)')
    params.push(args.before)
  }
  const { limit = 1, page = 0 } = args
  const order = args.sort_by === 'oldest' ? 'ASC' : 'DESC'
  const rows = db
    .prepare(`${where.join(' AND ')} ORDER BY m.timestamp ${order},m.id ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, page * limit)
  return rows
}

function list() {
  const rows = filtered()
  const result = new Map<string, Row>()
  for (const row of rows) {
    const { before, after } =
      args.include_context === true
        ? around(row, args.context_before ?? 1, args.context_after ?? 1)
        : { before: [], after: [] }
    for (const entry of [...before, row, ...after]) {
      result.set(JSON.stringify([entry.chat_jid, entry.id]), entry)
    }
    if (result.size > 1500) {
      throw new Error('Narrow the search')
    }
  }
  return [...result.values()].map(format)
}

function run() {
  switch (tool) {
    case 'list_chats':
    case 'get_contact_chats':
      return chats()
    case 'get_chat':
    case 'get_direct_chat_by_contact':
      return chats()[0] ?? {}
    case 'search_contacts':
      return search()
    case 'get_contact':
      return contact()
    case 'list_messages':
      return list()
    case 'get_last_interaction':
      return list()[0] ?? {}
    case 'get_message_context':
      return context()
    default:
      throw new Error('Unsupported tool')
  }
}
try {
  const text = JSON.stringify(run())
  if (Buffer.byteLength(text) > 2 * 1024 * 1024) {
    throw new Error('Narrow the search')
  }
  parentPort?.postMessage(text)
} finally {
  db.close()
  contacts?.close()
}
