import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { MAIL_SEND_REASONS, secretNameProblem } from '@seti/shared'
import { agentPaths, type AgentRef } from '../agent-paths.js'
import { HttpError } from '../http.js'
import type { Fetch, McpTokens } from '../mcp-oauth.js'
import { GMAIL_HOST } from '../messaging/profiles.js'
import { mcpTokens } from '../sandbox-mcp.js'
import { moveInto } from '../workspace/files.js'
import { encodedPart, MailFailure, readPayload } from './message.js'
import { contentId, isAttachment, type GmailPart } from './parts.js'

const MAX_BYTES = 25 * 1024 * 1024
const FILE_TYPE = /^[a-z0-9][\w!#$&^.+-]{0,126}\/[a-z0-9][\w!#$&^.+-]{0,126}$/
const FOLDERS = ['Downloads', 'Gmail']
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

interface Access {
  tokens: Pick<McpTokens, 'logins' | 'tokenFor'>
  fetcher: Fetch
}

function safeName(raw: string) {
  const leaf = path.win32
    .basename(raw)
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} ()_.-]/gu, '_')
    .trim()
  const name = leaf.replace(/^[. ]+/, '')
  return name === '' || Buffer.byteLength(name) > 220 || secretNameProblem(name) !== null ? 'attachment.bin' : name
}

function attachments(root: GmailPart) {
  const found: GmailPart[] = []
  const visit = (part: GmailPart) => {
    if (part.mimeType.startsWith('multipart/')) {
      part.parts.forEach(visit)
    } else if (isAttachment(part) || (part.mimeType.startsWith('image/') && contentId(part) !== null)) {
      found.push(part)
    }
  }
  visit(root)
  return found
}

function namedLogin(tokens: Access['tokens'], server: string) {
  const matches = tokens
    .logins()
    .filter((login) => login.name === server && login.url.href === `https://${GMAIL_HOST}/mcp/v1`)
  const [login] = matches
  if (login === undefined || matches.length !== 1) {
    throw new HttpError(403, 'Choose a single signed-in Gmail connection')
  }
  return login
}

async function read(server: string, message: string, { tokens, fetcher }: Access) {
  const login = namedLogin(tokens, server)
  const token = await tokens.tokenFor(
    login.url,
    (one) => one.key === login.key && one.name === server && one.url.href === login.url.href,
  )
  if (token === null || token === '') {
    throw new HttpError(403, 'Sign in to this Gmail connection again')
  }
  // Refresh may rotate the saved credentials. Pin the resulting login through publication.
  const refreshed = namedLogin(tokens, server)
  if (refreshed.key !== login.key || (refreshed.accessToken !== token && refreshed.accessToken !== login.accessToken)) {
    throw new HttpError(403, 'The Gmail connection changed. Read the message again.')
  }
  const { root, message: answer } = await readPayload(token, message, fetcher)
  if (answer.id !== message) {
    throw new HttpError(502, 'Gmail returned a different message')
  }
  const entries = attachments(root).map((part, index) => {
    const name = safeName(part.filename)
    const type = FILE_TYPE.test(part.mimeType) ? part.mimeType : 'application/octet-stream'
    const size = part.size
    if (size === null) {
      throw new HttpError(502, 'Gmail did not report an attachment size')
    }
    // Gmail message IDs are immutable. Never accept a raw attachment URL or remote id from a caller.
    const id = sha256(JSON.stringify([login.key, message, index, name, type, size]))
    return { part, info: { id, name, type, size } }
  })
  const verifyLogin = () => {
    const current = namedLogin(tokens, server)
    if (
      current.key !== refreshed.key ||
      current.accessToken !== refreshed.accessToken ||
      current.refreshToken !== refreshed.refreshToken
    ) {
      throw new HttpError(403, 'The Gmail connection changed. Read the message again.')
    }
  }
  verifyLogin()
  return { entries, reading: { message, token, fetcher }, verifyLogin }
}

function failure(error: unknown): never {
  if (!(error instanceof MailFailure)) {
    throw error
  }
  if (error.reason === 'too_large') {
    throw new HttpError(413, 'Gmail response exceeds the download limit')
  }
  throw new HttpError(502, MAIL_SEND_REASONS[error.reason])
}

export async function listGmailAttachments(
  server: string,
  messageId: string,
  access: Access = { tokens: mcpTokens, fetcher: fetch },
) {
  const { entries } = await read(server, messageId, access).catch(failure)
  return entries.map((entry) => entry.info)
}

/** Pin each actual directory for the whole operation, rejecting links even between mkdir and open. */
async function inFolder<T>(
  dir: string,
  remaining: readonly string[],
  write: (folder: string) => Promise<T>,
): Promise<T> {
  const fd = fs.openSync(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW)
  try {
    const pinned = `/proc/self/fd/${String(fd)}`
    const [name, ...rest] = remaining
    if (name === undefined) {
      return await write(pinned)
    }
    const child = path.join(pinned, name)
    try {
      fs.mkdirSync(child, { mode: 0o700 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw e
      }
    }
    return await inFolder(child, rest, write)
  } finally {
    fs.closeSync(fd)
  }
}

async function publish(task: AgentRef, name: string, bytes: Buffer, authorize: () => Promise<void>) {
  const root = agentPaths(task).files
  try {
    return await inFolder(root, FOLDERS, async (dir) => {
      const temp = path.join(dir, `.${randomUUID()}.tmp`)
      const file = await fs.promises.open(temp, 'wx', 0o600)
      try {
        await file.writeFile(bytes)
        await authorize()
        const actual = fs.fstatSync(file.fd)
        const staged = fs.lstatSync(temp)
        if (
          actual.ino !== staged.ino ||
          actual.dev !== staged.dev ||
          fs.realpathSync(dir) !== path.join(fs.realpathSync(root), ...FOLDERS)
        ) {
          throw new HttpError(409, 'The download destination changed.')
        }
        return moveInto(dir, name, temp)
      } finally {
        try {
          await file.close()
        } finally {
          fs.rmSync(temp, { force: true })
        }
      }
    })
  } catch (e) {
    if (e instanceof HttpError) {
      throw e
    }
    throw new HttpError(409, 'Cannot save into Downloads/Gmail. Check the workspace folders and available space.')
  }
}

export async function saveGmailAttachment(
  task: AgentRef,
  { server, messageId, id }: { server: string; messageId: string; id: string },
  recheck: () => Promise<void>,
  access: Access = { tokens: mcpTokens, fetcher: fetch },
) {
  const { entries, reading, verifyLogin } = await read(server, messageId, access).catch(failure)
  const entry = entries.find((one) => one.info.id === id)
  if (!entry) {
    throw new HttpError(404, 'Choose an attachment listed for this message and account')
  }
  const { part, info } = entry
  if (info.size > MAX_BYTES) {
    throw new HttpError(413, 'The attachment exceeds 25 MB')
  }
  const encoded = await encodedPart(reading, part, info.size).catch(failure)
  if (encoded === null) {
    throw new HttpError(502, 'Gmail returned no attachment content')
  }
  const bytes = Buffer.from(encoded, 'base64url')
  if (bytes.byteLength !== info.size || bytes.toString('base64url') !== encoded.replace(/={1,2}$/, '')) {
    throw new HttpError(502, 'Gmail returned incomplete attachment content')
  }
  await recheck()
  verifyLogin()
  const name = await publish(task, info.name, bytes, async () => {
    await recheck()
    verifyLogin()
  })
  return { path: path.join(...FOLDERS, name), name, type: info.type, size: info.size, sha256: sha256(bytes) }
}
