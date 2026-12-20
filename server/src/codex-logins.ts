import { randomUUID } from 'node:crypto'
import { DEFAULT_PROFILE_ID } from '@seti/shared'
import { z } from 'zod'
import { audit } from './audit.js'
import { transaction } from './db.js'
import { fromDelegate } from './ea-guard.js'
import { HttpError } from './http.js'
import { secret, sealedSecrets } from './secrets.js'
import { assignedLogin, requireUnassigned } from './store/profile-logins.js'
import { secretRows } from './store/secrets.js'

const ACTIVE = 'codex_active'
const PREFIX = 'codex_login:'
const key = (id: string) => `codex_login:${id}` as const
const slot = z.object({ name: z.string(), auth: z.string() })

export const codexAudit = async (action: string) =>
  audit.record({
    actor: 'user',
    kind: 'system.runtime_changed',
    subject_type: 'system',
    subject_id: 'codex',
    summary: action,
    detail: { runtime: 'codex', changed: ['account'] },
  })

export function userOnly() {
  if (fromDelegate()) {
    throw new HttpError(403, 'Only the user can manage Codex accounts')
  }
}

export async function activeCodexLogin(profile: string) {
  const id = profile === DEFAULT_PROFILE_ID ? await secret(ACTIVE) : await assignedLogin(profile, 'codex')
  return id !== null && (await secretRows.get(key(id))) !== undefined ? id : null
}

export async function savedLogin(id: string) {
  const value = await secret(key(id))
  return value === null ? null : slot.parse(JSON.parse(value))
}

export async function loginNames() {
  if (fromDelegate()) {
    return []
  }
  const rows = await secretRows.withPrefix(PREFIX)
  const names = []
  for (const row of rows) {
    const id = row.name.slice(PREFIX.length)
    const saved = await savedLogin(id)
    if (saved !== null) {
      names.push({ id, name: saved.name })
    }
  }
  return names
}

export async function checkName(name: string, except?: string) {
  if ((await loginNames()).some((login) => login.id !== except && login.name.toLowerCase() === name.toLowerCase())) {
    throw new HttpError(409, 'Choose another name for this Codex login.')
  }
}

export async function saveLogin(name: string, auth: string) {
  const id = randomUUID()
  await transaction(async (db) => {
    await sealedSecrets.put(key(id), JSON.stringify({ name, auth }), db)
    await sealedSecrets.put(ACTIVE, id, db)
  })
  await codexAudit('Connected ChatGPT to Codex')
}

export async function rotateLogin(id: string, auth: string, next: string) {
  const current = await savedLogin(id)
  if (current !== null && current.auth === auth) {
    await sealedSecrets.replaceIf(key(id), JSON.stringify(current), JSON.stringify({ ...current, auth: next }))
  }
}

export async function changeLogin(id: string, action: 'select' | 'remove' | 'rename', name?: string) {
  userOnly()
  const current = await savedLogin(id)
  if (current === null) {
    throw new HttpError(404, 'Unknown Codex login')
  }
  if (action === 'select') {
    await sealedSecrets.put(ACTIVE, id)
  } else if (action === 'remove') {
    await requireUnassigned('codex', id)
    const active = await activeCodexLogin(DEFAULT_PROFILE_ID)
    await transaction(async (db) => {
      await sealedSecrets.remove(key(id), db)
      if (active === id) {
        await sealedSecrets.remove(ACTIVE, db)
      }
    })
  } else if (name !== undefined) {
    await checkName(name, id)
    if (!(await sealedSecrets.replaceIf(key(id), JSON.stringify(current), JSON.stringify({ ...current, name })))) {
      throw new HttpError(409, 'Login changed. Try again.')
    }
  }
  await codexAudit(`Codex login change (${action})`)
}
