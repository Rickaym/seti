import type { ModDetail, ModList } from '@seti/shared'
import { afterAll, describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { modHost } from '../mods/bundled.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'

const app = createApp()
const { sendOk, sendRaw } = userApi(app)

afterAll(() => {
  modHost.stopAll()
})

describe('Settings, Mods', () => {
  it('lists each mod with its display name and icon, and its page with its README and changelog', async () => {
    const list = await sendOk<ModList>('GET', '/mods')
    expect(list.mods.find((mod) => mod.id === 'previews')).toMatchObject({
      name: 'Previews',
      display_name: 'Previews',
      icon: { kind: 'lucide', name: 'eye' },
    })
    const detail = await sendOk<ModDetail>('GET', '/mods/weather')
    expect(detail.readme).toMatch(/^# Weather\n/)
    expect(detail.changelog).toMatch(/^# Changelog\n/)
  })

  it('lists the sample off, with its capabilities in plain words', async () => {
    const list = await sendOk<ModList>('GET', '/mods')
    expect(list.safe_mode).toBe(false)
    expect(list.mods.find((mod) => mod.id === 'catppuccin')).toMatchObject({
      tier: 'theme',
      capabilities: [],
      points: ['themes'],
      problem: null,
    })
    expect(list.mods.filter((mod) => mod.tier !== 'theme').map((mod) => mod.id)).toEqual([
      'blobs',
      'draw',
      'dreaming',
      'github-webhooks',
      'gmail-attachments',
      'grid',
      'html-preview',
      'meet',
      'native-slack',
      'poller-templates',
      'pr-previews',
      'previews',
      'rich-status',
      'sentry-webhooks',
      'side-chat',
      'text-pad',
      'twemoji',
      'vim',
      'weather',
      'whats-new',
      'sample',
      'view-test',
    ])
    expect(list.mods.filter((mod) => mod.id === 'sample')).toEqual([
      expect.objectContaining({
        id: 'sample',
        tier: 'bundled',
        enabled: false,
        running: false,
        restart: false,
        problem: null,
        capabilities: [
          'Keeps up to 1 MB of its own data in Seti.',
          'Sends you notifications: Sample hello.',
          'Reads through your own sign-in to google-calendar, only with tools the server marks read-only. ' +
            'It never sees your token.',
          'Reads Tunes (scopes tunes-read; sign-in at accounts.tunes.test; only GET https://api.tunes.test/v1/now ' +
            'with types) through a sign-in Seti holds for you. Seti sends each request itself and the mod never ' +
            'sees your token.',
        ],
        notifications: [
          { id: 'hello', title: 'Sample hello', description: 'When the sample says hello', enabled: true },
        ],
      }),
    ])
  })

  it('turns a mod on and off at runtime, serving its routes only while on, and audits each change', async () => {
    expect((await sendRaw('GET', '/mods/sample/hello')).status).toBe(404)
    expect((await sendOk<ModDetail>('PATCH', '/mods/sample', { enabled: true })).running).toBe(true)
    await auditEvents.settled()
    expect(await auditEvents.latest('mod.enabled')).toMatchObject({ actor: 'user', subject_id: 'sample' })
    expect(await sendOk('GET', '/mods/sample/hello')).toEqual({ text: 'Hello' })
    expect(await sendOk('POST', '/mods/sample/count', {})).toEqual({ count: 1 })
    await auditEvents.settled()
    expect(await auditEvents.latest('mod.sample.counted')).toMatchObject({
      actor: 'mod:sample',
      summary: 'The sample counted to 1',
      detail: { count: 1, via: 'mod', mod: 'sample' },
    })
    const saved = await sendOk<ModDetail>('PATCH', '/mods/sample', {
      settings: { greeting: 'Hi there', loud: true },
      notifications: { hello: false },
    })
    expect(saved.settings.map((entry) => entry.value)).toEqual(['Hi there', true, 'off'])
    expect(saved.notifications[0]?.enabled).toBe(false)
    expect(await sendOk('GET', '/mods/sample/hello')).toEqual({ text: 'HI THERE' })
    await auditEvents.settled()
    expect((await auditEvents.latest('mod.settings_changed'))?.detail).toMatchObject({
      keys: ['greeting', 'loud', 'notifications.hello'],
    })
    await sendOk('PATCH', '/mods/sample', { enabled: false })
    expect((await sendRaw('GET', '/mods/sample/hello')).status).toBe(404)
  })

  it('refuses settings the manifest does not declare or allow', async () => {
    expect((await sendRaw('PATCH', '/mods/sample', { settings: { greeting: 5 } })).status).toBe(400)
    expect((await sendRaw('PATCH', '/mods/sample', { settings: { colour: 'red' } })).status).toBe(400)
    expect((await sendRaw('PATCH', '/mods/sample', { notifications: { nope: true } })).status).toBe(400)
    expect((await sendRaw('PATCH', '/mods/nothing', { enabled: true })).status).toBe(404)
  })

  it('lets the EA turn an ordinary bundled mod on, and keeps safe mode the user alone', async () => {
    expect((await sendOk<ModDetail>('PATCH', '/mods/vim', { enabled: true }, EA_AUTH)).enabled).toBe(true)
    await auditEvents.settled()
    expect((await auditEvents.latest('mod.enabled'))?.detail).toMatchObject({ via: 'ea', mod: 'vim' })
    await sendOk('PATCH', '/mods/vim', { enabled: false }, EA_AUTH)
    const refused = await sendRaw('PUT', '/mods', { safe_mode: true }, EA_AUTH)
    expect(refused.status).toBe(403)
    const safe = await sendOk<ModList>('PUT', '/mods', { safe_mode: true })
    expect(safe).toMatchObject({ safe_mode: true })
    const required = safe.mods.filter((mod) => mod.required)
    expect(required.every((mod) => mod.enabled && !mod.held_by_safe_mode)).toBe(true)
    await auditEvents.settled()
    expect(await auditEvents.latest('mod.safe_mode_changed')).toMatchObject({ summary: 'Turned mod safe mode on' })
    await sendOk('PUT', '/mods', { safe_mode: false })
  })

  it('keeps a mod that reads through your MCP sign-ins the user alone, on, off and in its settings', async () => {
    const sample = await sendOk<ModDetail>('GET', '/mods/sample')
    expect(sample.security_sensitive).toBe(true)
    const refusal = 'Only the user changes the Sample mod, in Seti'
    for (const change of [{ enabled: true }, { settings: { greeting: 'Hi' } }]) {
      const res = await sendRaw('PATCH', '/mods/sample', change, EA_AUTH)
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error?: { detail?: string } }).error?.detail).toBe(refusal)
    }
    expect((await sendOk<ModDetail>('GET', '/mods/sample')).settings[0]?.value).toBe(sample.settings[0]?.value)
    expect(modHost.get('sample')?.enabled).toBe(false)
  })

  it('keeps required mods on for the user and the EA, while their settings still change', async () => {
    const list = await sendOk<ModList>('GET', '/mods')
    const required = list.mods.filter((mod) => mod.required)
    expect(required.map((mod) => mod.id).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'github-webhooks',
      'poller-templates',
      'previews',
      'whats-new',
    ])
    expect(required.every((mod) => mod.enabled && mod.tier === 'bundled')).toBe(true)
    for (const auth of [USER_AUTH, EA_AUTH]) {
      const refused = await sendRaw('PATCH', '/mods/previews', { enabled: false, settings: { pdf: false } }, auth)
      expect(refused.status).toBe(409)
      expect(await refused.text()).toContain('The Previews mod is part of Seti and always on')
    }
    expect((await sendOk<ModDetail>('GET', '/mods/previews')).off_switches).toEqual([])
    expect((await sendOk<ModDetail>('PATCH', '/mods/previews', { enabled: true })).enabled).toBe(true)
    const saved = await sendOk<ModDetail>('PATCH', '/mods/previews', { settings: { pdf: false } }, EA_AUTH)
    expect(saved.off_switches).toEqual(['pdf'])
    await sendOk('PATCH', '/mods/previews', { settings: { pdf: true } })
    const uninstall = await sendRaw('POST', '/mod-admin/mods/previews/uninstall', { delete_data: false })
    expect(uninstall.status).toBe(409)
  })

  it("filters the audit log by mods and by a mod's own kind", async () => {
    const page = await sendOk<{ events: { actor: string }[] }>('GET', '/audit?actor=mod')
    expect(page.events.length).toBeGreaterThan(0)
    expect(page.events.every((event) => event.actor.startsWith('mod:'))).toBe(true)
    const counted = await sendOk<{ events: { kind: string }[] }>('GET', '/audit?kind=mod.sample.counted')
    expect(counted.events.map((event) => event.kind)).toEqual(['mod.sample.counted'])
    expect((await sendRaw('GET', '/audit?kind=mod.Bad')).status).toBe(400)
  })
})
