import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_PROFILE_ID } from '@seti/shared'
import { z } from 'zod'
import { copyState } from './codex-install.js'
import {
  activeCodexLogin,
  userOnly,
  saveLogin,
  savedLogin,
  rotateLogin,
  checkName,
  codexAudit,
} from './codex-logins.js'
import { CODEX_PIN } from './codex-pin.js'
import { dropTempHome, makeTempHome } from './codex-temp-homes.js'
import { HttpError } from './http.js'
import { endGroup } from './process-group.js'
import { JsonRpc } from './runtimes/json-rpc.js'
import { codexSettings } from './store/codex-settings.js'

const file = (dir: string) => path.join(dir, 'auth.json')
const login = z.object({
  type: z.literal('chatgptDeviceCode'),
  verificationUrl: z.url().refine((value) => new URL(value).origin === 'https://auth.openai.com'),
  userCode: z.string().min(1),
  loginId: z.string(),
})
const completed = z.object({ loginId: z.string(), success: z.boolean() })
const stored = z.object({ tokens: z.object({ access_token: z.string().min(1), account_id: z.string().min(1) }) })
const error = () =>
  new HttpError(502, 'Codex sign-in failed. Check that device code login is enabled in ChatGPT and try again.')

function authFile(dir: string) {
  const text = fs.readFileSync(file(dir), 'utf8')
  stored.parse(JSON.parse(text))
  return text
}

/** Only the verified program handles account credentials, in a private home outside agent mounts. */
async function program() {
  const settings = await codexSettings.get()
  if (!settings.enabled || settings.program !== null) {
    throw new HttpError(409, 'Enable the Seti-managed Codex program to sign in with ChatGPT.')
  }
  // The first limits refresh races startup verification. Do not cache that as a provider failure.
  const copy = await copyState(CODEX_PIN, true)
  if (copy.state !== 'ready') {
    throw new HttpError(409, 'Wait for Codex to finish installing.')
  }
  return copy.program
}

/** Account calls need no plugins; with them on, each run starts git to clone Codex's catalog. */
const CLIENT_ARGS = ['-c', 'cli_auth_credentials_store="file"', '-c', 'features.plugins=false']

/** Its own process group, so closing it also ends what Codex started and would leave behind. */
function client(binary: string, dir: string) {
  const child = spawn(binary, ['app-server', '--listen', 'stdio://', ...CLIENT_ARGS], {
    cwd: dir,
    env: { HOME: dir, CODEX_HOME: dir, PATH: '/usr/bin:/bin' },
    detached: true,
  })
  let complete: (params: unknown) => void = (_params: unknown) => undefined
  const finished = new Promise<unknown>((resolve) => {
    complete = resolve
  })
  const rpc = new JsonRpc(child, { stamped: false, failed: close })
  const childClosed = new Promise<void>((resolve) => {
    child.once('close', () => {
      resolve()
    })
  })
  let ending: Promise<void> = Promise.resolve()
  let closed = false
  function close() {
    if (closed) {
      return
    }
    closed = true
    clearTimeout(timer)
    complete(null)
    rpc.end(error())
    ending = child.pid === undefined ? Promise.resolve() : endGroup(child.pid)
  }
  const timer = setTimeout(close, 30000)
  child.on('error', close)
  void rpc
    .read({
      asked: ({ id }) => {
        rpc.refuse(id, 'Account operations only')
      },
      notified: ({ method, params }) => {
        if (method === 'account/login/completed') {
          complete(params)
        }
      },
      garbled: () => undefined,
    })
    .then(close, close)
  const ready = rpc
    .request('initialize', {
      clientInfo: { name: 'seti', title: 'Seti', version: '1' },
      capabilities: { experimentalApi: true },
    })
    .then(() => {
      rpc.notify('initialized')
    })
  return {
    rpc,
    ready,
    close,
    finished,
    /** Closes it and resolves once it and everything it started are gone. */
    end: async () => {
      close()
      await ending
      await childClosed
    },
    extend: () => {
      clearTimeout(timer)
    },
  }
}

let pending: ReturnType<typeof client> | null = null
export const signingIn = () => pending !== null

/** Publish the new login only after the matching completion. Cancellation leaves no usable login. */
async function finish(active: ReturnType<typeof client>, dir: string, id: string, name: string) {
  const timer = setTimeout(active.close, 15 * 60_000)
  try {
    const result = completed.safeParse(await active.finished).data
    if (pending === active && result?.loginId === id && result.success) {
      await saveLogin(name, authFile(dir))
    }
  } finally {
    clearTimeout(timer)
    await active.end()
    await dropTempHome(dir)
    if (pending === active) {
      pending = null
    }
  }
}

export async function beginCodexLogin(name: string) {
  userOnly()
  await checkName(name)
  const binary = await program()
  if (pending !== null) {
    throw new HttpError(409, 'Cancel the current sign-in first.')
  }
  const dir = makeTempHome('pending')
  const active = client(binary, dir)
  pending = active
  try {
    await active.ready
    const start = login.parse(await active.rpc.request('account/login/start', { type: 'chatgptDeviceCode' }))
    active.extend()
    void finish(active, dir, start.loginId, name).catch(() => undefined)
    return { verificationUrl: start.verificationUrl, userCode: start.userCode }
  } catch {
    await active.end()
    await dropTempHome(dir)
    if (pending === active) {
      pending = null
    }
    throw error()
  }
}

const refreshing = new Map<string, Promise<void>>()

export async function cancelLogin() {
  userOnly()
  pending?.close()
  pending = null
  await codexAudit('Cancelled Codex sign-in')
}

async function refresh(id: string, auth: string) {
  const binary = await program()
  const dir = makeTempHome('refresh')
  try {
    fs.writeFileSync(file(dir), auth, { mode: 0o600 })
    const active = client(binary, dir)
    try {
      await active.ready
      await active.rpc.request('getAuthStatus', { includeToken: false, refreshToken: true })
      await rotateLogin(id, auth, authFile(dir))
    } finally {
      await active.end()
    }
  } finally {
    await dropTempHome(dir)
  }
}

/** Expiry only schedules renewal. The native client owns refresh and ChatGPT verifies the token. */
function expiresSoon(token: string) {
  try {
    const payload = Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()
    return z.object({ exp: z.number() }).parse(JSON.parse(payload)).exp * 1000 < Date.now() + 120000
  } catch {
    return true
  }
}

export async function accountToken(profileId: string, id: string) {
  if (profileId !== DEFAULT_PROFILE_ID && (await activeCodexLogin(profileId)) !== id) {
    return null
  }
  const settings = await codexSettings.get()
  if (!settings.enabled || settings.program !== null) {
    return null
  }
  const saved = await savedLogin(id)
  if (saved === null) {
    return null
  }
  const current = stored.parse(JSON.parse(saved.auth)).tokens
  if (!expiresSoon(current.access_token)) {
    return current
  }
  const renewal =
    refreshing.get(id) ??
    refresh(id, saved.auth).finally(() => {
      refreshing.delete(id)
    })
  refreshing.set(id, renewal)
  await renewal
  const fresh = await savedLogin(id)
  return fresh === null ? null : stored.parse(JSON.parse(fresh.auth)).tokens
}

/** Only pass the short-lived access token to an isolated client. Never rotate a host login here. */
export async function readCodexLimits(tokens: { access_token: string; account_id: string }) {
  const binary = await program()
  const dir = makeTempHome('limits')
  try {
    const active = client(binary, dir)
    try {
      await active.ready
      await active.rpc.request('account/login/start', {
        type: 'chatgptAuthTokens',
        accessToken: tokens.access_token,
        chatgptAccountId: tokens.account_id,
      })
      return await active.rpc.request('account/rateLimits/read', {})
    } finally {
      await active.end()
    }
  } finally {
    await dropTempHome(dir)
  }
}
