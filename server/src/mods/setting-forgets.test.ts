import { modManifest } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { modData } from '../store/mods.js'
import { userApi } from '../test-api.js'
import { manifestOf } from '../test-mod-packages.js'
import { modHost } from './bundled.js'
import { forgetTurnedOff } from './setting-forgets.js'

const manifest = modManifest.parse(
  manifestOf('keeper', {
    contributes: {
      settings: { sync: { type: 'boolean', title: 'Sync', default: true, forgets: ['cache', 'pick'] } },
    },
  }),
)

const hold = async (key: string, value: string) => {
  await sql`INSERT INTO mod_data (mod_id, key, value, bytes, updated_at)
    VALUES ('keeper', ${key}, ${value}::jsonb, ${value.length}, now()::text)
    ON CONFLICT (mod_id, key) DO UPDATE SET value = excluded.value`
}

const held = async () =>
  (await sql<{ key: string }[]>`SELECT key FROM mod_data WHERE mod_id = 'keeper' ORDER BY key`).map((row) => row.key)

const latest = async (kind: 'mod.data_forgotten' | 'mod.data_forget_failed' | 'mod.settings_changed') => {
  await auditEvents.settled()
  return auditEvents.latest(kind)
}

afterEach(async () => {
  vi.restoreAllMocks()
  await sql`DELETE FROM mod_data WHERE mod_id = 'keeper'`
})

afterAll(() => {
  modHost.stopAll()
})

describe('a setting that forgets', () => {
  it('deletes the keys it names when saved off, a key holding null too, and keeps the rest', async () => {
    await hold('cache', '{"n": 1}')
    await hold('pick', 'null')
    await hold('other', '1')
    await forgetTurnedOff(manifest, { sync: false })
    expect(await held()).toEqual(['other'])
    expect(await latest('mod.data_forgotten')).toMatchObject({
      actor: 'user',
      detail: { mod: 'keeper', setting: 'sync', keys: ['cache', 'pick'] },
    })
  })

  it('does nothing when the setting is saved on, or holds nothing to forget', async () => {
    await hold('cache', '1')
    await forgetTurnedOff(manifest, { sync: true })
    expect(await held()).toEqual(['cache'])
    const before = await latest('mod.data_forgotten')
    await sql`DELETE FROM mod_data WHERE mod_id = 'keeper'`
    await forgetTurnedOff(manifest, { sync: false })
    expect((await latest('mod.data_forgotten'))?.id).toBe(before?.id)
  })

  it('records the agent that saved it off as the actor, not the user', async () => {
    await hold('cache', '1')
    const agent = { id: 'agent-forgets', title: 'Builder', seti_control: 'full' as const }
    await asAgent(agent, async () => forgetTurnedOff(manifest, { sync: false }))
    expect(await latest('mod.data_forgotten')).toMatchObject({
      actor: 'agent',
      detail: { via: 'seti_tools', agent_id: 'agent-forgets', keys: ['cache'] },
    })
  })

  it('records a failed delete and refuses, naming the keys, never their values', async () => {
    vi.spyOn(modData, 'deleteKeys').mockRejectedValue(new Error('the database is down'))
    await expect(forgetTurnedOff(manifest, { sync: false })).rejects.toMatchObject({ status: 500 })
    expect(await latest('mod.data_forget_failed')).toMatchObject({
      detail: { mod: 'keeper', setting: 'sync', keys: ['cache', 'pick'] },
    })
  })

  it('audits the settings change even when the delete then fails', async () => {
    const { send } = userApi(createApp())
    const before = await latest('mod.settings_changed')
    vi.spyOn(modData, 'deleteKeys').mockRejectedValue(new Error('the database is down'))
    const saved = await send('PATCH', '/mods/rich-status', { settings: { wispr: false } })
    expect(saved.status).toBe(500)
    const changed = await latest('mod.settings_changed')
    expect(changed?.id).not.toBe(before?.id)
    expect(changed).toMatchObject({ subject_id: 'rich-status', detail: { keys: ['wispr'] } })
    expect(await latest('mod.data_forget_failed')).toMatchObject({ detail: { mod: 'rich-status', keys: ['self'] } })
  })
})
