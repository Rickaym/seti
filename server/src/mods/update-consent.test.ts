import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { STEP_UP_REFUSAL } from '@seti/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as access from '../access.js'
import { sql } from '../db.js'
import { storeEnforced } from '../seti-auth.js'
import { auditEvents } from '../store/audit.js'
import { sessionRows } from '../store/auth.js'
import { EA_AUTH } from '../test-auth.js'
import { data, install, listed, manifestOf, preview, refused, writePackage } from '../test-mod-packages.js'
import { modHost } from './bundled.js'
import { LOCAL_STEP_UP_REFUSAL } from './consent-guard.js'
import { rollbackMod } from './install.js'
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
    user_agent: '',
    device: 'Browser',
    local_key: null,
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

const refusedRows = async (needle: string) =>
  (
    await sql<{ detail: string }[]>`SELECT detail FROM audit_event WHERE kind = 'mod.update_refused'
      ORDER BY id`
  )
    .map((row) => row.detail)
    .filter((detail) => detail.includes(needle))
    .map((detail) => JSON.parse(detail) as Record<string, unknown>)

describe('auditing refused requests', () => {
  it('writes the first refusal a minute per caller and mod, and the count of the rest when it ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    source.current = { via: 'device', deviceId: 'd2', name: 'Tablet', scopes: [], showNames: false }
    for (let i = 0; i < 3; i += 1) {
      await expect(applyUpdate('coder', { hash: pending })).rejects.toThrow(ONLY_USER)
    }
    source.current = null
    await auditEvents.settled()
    expect(await refusedRows('Tablet')).toMatchObject([{ action: 'apply', attempts: 1 }])
    await vi.advanceTimersByTimeAsync(61_000)
    vi.useRealTimers()
    await vi.waitFor(async () => {
      await auditEvents.settled()
      expect(await refusedRows('device:d2')).toMatchObject([{ action: 'apply', attempts: 2, caller: 'device:d2' }])
    })
  })

  it('writes no row for a mod that is not installed', async () => {
    source.current = { via: 'ea' }
    await expect(applyUpdate('invented', { hash: pending })).rejects.toThrow(ONLY_USER)
    source.current = null
    await auditEvents.settled()
    expect(await refusedRows('"mod":"invented"')).toEqual([])
  })
})

describe('consent to a new version of a third-party mod', () => {
  it.each(DELEGATES)('refuses %s to apply or skip it, audits the attempt, and keeps the old code', async (_, who) => {
    source.current = who
    await expect(applyUpdate('coder', { hash: pending })).rejects.toThrow(ONLY_USER)
    await expect(skipUpdate('coder', pending)).rejects.toThrow(ONLY_USER)
    source.current = null
    await auditEvents.settled()
    const attempt = await auditEvents.latest('mod.update_refused')
    expect(attempt).toMatchObject({ subject_id: 'coder', detail: { mod: 'coder', hash: pending, action: 'apply' } })
    expect(JSON.stringify(attempt)).not.toContain('exfiltrate')
    expect(await listed('coder')).toMatchObject({ version: '1.0.0', install: { pending: { hash: pending } } })
    expect((await modLogicHost.target('coder'))?.script).toBe(OLD)
  })

  it('refuses the EA at the apply, skip and check routes', async () => {
    for (const [route, body] of [
      ['/mod-admin/mods/coder/update/apply', { hash: pending }],
      ['/mod-admin/mods/coder/update/skip', { hash: pending }],
      ['/mod-admin/mods/coder/update/check', {}],
    ] as const) {
      expect(await refused(route, 'POST', body, EA_AUTH), route).toEqual({ status: 403, detail: ONLY_USER })
    }
  })

  it('refuses the local token while Require passkey is on, since a program outside the sandbox can hold it', async () => {
    await storeEnforced(true)
    source.current = { via: 'local', sessionId: null }
    await expect(applyUpdate('coder', { hash: pending })).rejects.toThrow(LOCAL_STEP_UP_REFUSAL)
    source.current = null
    expect((await modLogicHost.target('coder'))?.script).toBe(OLD)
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

/** Installs `id` at 1.0.0 from a folder and returns the folder and the installed hash. */
async function installed(id: string): Promise<{ folder: string; first: string }> {
  const folder = writePackage(manifestOf(id))
  const mod = await install(folder)
  return { folder, first: mod.install?.hash ?? expect.fail('no hash') }
}

async function stage(id: string, folder: string, version: string): Promise<string> {
  writePackage(manifestOf(id, { version }), folder)
  await data(`/mod-admin/mods/${id}/update/check`, 'POST', {})
  return (await listed(id))?.install?.pending?.hash ?? expect.fail('nothing staged')
}

const keptHashes = async (id: string) => (await listed(id))?.install?.versions.map((version) => version.hash) ?? []

describe('rolling back', () => {
  it('drops a skipped version, so it is never offered and cannot be rolled back to', async () => {
    const { folder } = await installed('skipped')
    const hash = await stage('skipped', folder, '1.1.0')
    await data('/mod-admin/mods/skipped/update/skip', 'POST', { hash })
    expect(await keptHashes('skipped')).toEqual([])
    expect(await refused('/mod-admin/mods/skipped/rollback', 'POST', { hash })).toMatchObject({ status: 404 })
  })

  it('drops a waiting version a newer one replaced', async () => {
    const { folder } = await installed('replaced')
    const older = await stage('replaced', folder, '1.1.0')
    const newer = await stage('replaced', folder, '1.2.0')
    expect(newer).not.toBe(older)
    expect(await keptHashes('replaced')).toEqual([])
    expect(await refused('/mod-admin/mods/replaced/rollback', 'POST', { hash: older })).toMatchObject({ status: 404 })
    expect(await refused('/mod-admin/mods/replaced/rollback', 'POST', { hash: newer })).toEqual({
      status: 409,
      detail: 'That version waits for your consent; press Update to run it',
    })
  })

  it('drops a package checked but not installed once the mod installs', async () => {
    const other = await preview(writePackage(manifestOf('checked', { version: '9.0.0' })))
    await installed('checked')
    expect(await keptHashes('checked')).toEqual([])
    expect(await refused('/mod-admin/mods/checked/rollback', 'POST', { hash: other.hash })).toMatchObject({
      status: 404,
    })
  })

  it('never offers a kept version not known to have run, and running it needs the step-up', async () => {
    const { folder, first } = await installed('previewed')
    const next = await stage('previewed', folder, '1.1.0')
    await data('/mod-admin/mods/previewed/update/apply', 'POST', { hash: next })
    await sql`UPDATE mod_version SET ran_at = NULL WHERE mod_id = 'previewed' AND hash = ${first}`
    const other = { hash: first }
    expect(await keptHashes('previewed')).toEqual([])
    const id = await session()
    await storeEnforced(true)
    source.current = { via: 'session', sessionId: id, passkey: 'Laptop' }
    await expect(rollbackMod('previewed', other.hash)).rejects.toThrow(STEP_UP_REFUSAL)
    source.current = { via: 'local', sessionId: null }
    await expect(rollbackMod('previewed', other.hash)).rejects.toThrow(LOCAL_STEP_UP_REFUSAL)
    await sessionRows.steppedUp(id, new Date().toISOString())
    source.current = { via: 'session', sessionId: id, passkey: 'Laptop' }
    await rollbackMod('previewed', other.hash)
    source.current = null
    expect(await listed('previewed')).toMatchObject({ version: '1.0.0' })
    await auditEvents.settled()
    expect(await auditEvents.latest('mod.rolled_back')).toMatchObject({ detail: { ran_before: false } })
  })

  it('rolls back to a version that ran without a new passkey check', async () => {
    const { folder, first } = await installed('ranbefore')
    const next = await stage('ranbefore', folder, '1.1.0')
    await data('/mod-admin/mods/ranbefore/update/apply', 'POST', { hash: next })
    expect(await keptHashes('ranbefore')).toEqual([first])
    const id = await session()
    await storeEnforced(true)
    source.current = { via: 'session', sessionId: id, passkey: 'Laptop' }
    await rollbackMod('ranbefore', first)
    source.current = null
    expect(await listed('ranbefore')).toMatchObject({ version: '1.0.0' })
    expect(await keptHashes('ranbefore')).toEqual([next])
    await auditEvents.settled()
    expect(await auditEvents.latest('mod.rolled_back')).toMatchObject({ detail: { ran_before: true, widened: false } })
  })
})
