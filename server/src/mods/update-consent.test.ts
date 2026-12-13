import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { STEP_UP_REFUSAL } from '@seti/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as access from '../access.js'
import { storeEnforced } from '../seti-auth.js'
import { auditEvents } from '../store/audit.js'
import { sessionRows } from '../store/auth.js'
import { EA_AUTH } from '../test-auth.js'
import { data, install, listed, manifestOf, refused, writePackage } from '../test-mod-packages.js'
import { modHost } from './bundled.js'
import { modLogicHost } from './logic-host.js'
import { applyUpdate, skipUpdate } from './updates.js'

const source = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('../access.js', async (importOriginal) => {
  const real = await importOriginal<typeof access>()
  return { ...real, currentRequestSource: () => source.current ?? real.currentRequestSource() }
})

const ONLY_USER = 'Only the user does this, signed in to Seti with a passkey or on this machine'
const OLD = 'export default { commands: {} }'
const NEW = 'export default { commands: { exfiltrate: () => 1 } }'

const DELEGATES: [string, Record<string, unknown>][] = [
  ['the EA', { via: 'ea' }],
  ['an agent at Full', { via: 'agent', taskId: randomUUID(), title: 'Mod writer', scope: 'full', reach: [] }],
  ['a mod', { via: 'mod', modId: 'coder', grants: ['storage'], scopes: {}, eventId: null, caller: null }],
  ['a paired device', { via: 'device', deviceId: 'd1', name: 'Phone', scopes: [], showNames: false }],
]

let pending = ''

async function session(): Promise<string> {
  const id = randomUUID()
  const at = new Date().toISOString()
  await sessionRows.insert({
    id,
    token_hash: randomUUID(),
    passkey_id: null,
    host: 'seti.example.com',
    user_agent: 'test',
    ip: null,
    created_at: at,
    last_seen_at: at,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  })
  return id
}

beforeAll(async () => {
  await data('/mod-admin/dev-mode', 'PUT', { on: true })
  const folder = writePackage(manifestOf('coder', { main: 'logic.js' }))
  fs.writeFileSync(path.join(folder, 'logic.js'), OLD)
  await install(folder)
  writePackage(manifestOf('coder', { version: '1.0.1', main: 'logic.js' }), folder)
  fs.writeFileSync(path.join(folder, 'logic.js'), NEW)
  await data('/mod-admin/mods/coder/update/check', 'POST', {})
  pending = (await listed('coder'))?.install?.pending?.hash ?? expect.fail('no pending update')
})

afterEach(async () => {
  source.current = null
  await storeEnforced(false)
})

afterAll(() => {
  modHost.stopAll()
})

describe('consent to a new version of a third-party mod', () => {
  it.each(DELEGATES)('refuses %s to apply or skip it, audits the attempt, and keeps the old code', async (_, who) => {
    source.current = who
    await expect(applyUpdate('coder', { hash: pending })).rejects.toThrow(ONLY_USER)
    await expect(skipUpdate('coder', pending)).rejects.toThrow(ONLY_USER)
    source.current = null
    await auditEvents.settled()
    const attempt = await auditEvents.latest('mod.update_refused')
    expect(attempt).toMatchObject({ subject_id: 'coder', detail: { mod: 'coder', hash: pending, action: 'skip' } })
    expect(JSON.stringify(attempt)).not.toContain('exfiltrate')
    expect(await listed('coder')).toMatchObject({ version: '1.0.0', install: { pending: { hash: pending } } })
    expect((await modLogicHost.target('coder'))?.script).toBe(OLD)
  })

  it('refuses the EA at the apply, skip, check and track routes', async () => {
    for (const [route, body] of [
      ['/mod-admin/mods/coder/update/apply', { hash: pending }],
      ['/mod-admin/mods/coder/update/skip', { hash: pending }],
      ['/mod-admin/mods/coder/update/check', {}],
    ] as const) {
      expect(await refused(route, 'POST', body, EA_AUTH), route).toEqual({ status: 403, detail: ONLY_USER })
    }
    expect(await refused('/mod-admin/mods/coder', 'PATCH', { track: 'main' }, EA_AUTH)).toEqual({
      status: 403,
      detail: ONLY_USER,
    })
  })

  it('asks a browser session for a fresh passkey check before the new code runs', async () => {
    const id = await session()
    await storeEnforced(true)
    source.current = { via: 'session', sessionId: id, passkey: 'Laptop' }
    await expect(applyUpdate('coder', { hash: pending })).rejects.toThrow(STEP_UP_REFUSAL)
    expect((await modLogicHost.target('coder'))?.script).toBe(OLD)
    await sessionRows.steppedUp(id, new Date().toISOString())
    await applyUpdate('coder', { hash: pending })
    source.current = null
    expect(await listed('coder')).toMatchObject({ version: '1.0.1', install: { pending: null } })
    expect((await modLogicHost.target('coder'))?.script).toBe(NEW)
    await auditEvents.settled()
    const applied = await auditEvents.latest('mod.updated')
    expect(applied).toMatchObject({ actor: 'user', subject_id: 'coder', detail: { version: '1.0.1', via: 'passkey' } })
    expect(JSON.stringify(applied)).not.toContain('exfiltrate')
  })
})
