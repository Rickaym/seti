import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CODEX_SETTINGS_DEFAULTS, type NotificationPayload, type RuntimesStatus } from '@seti/shared'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { CODEX_PIN } from './codex-pin.js'
import { requireRuntime } from './codex-status.js'
import { forgetVersions } from './program-version.js'
import { checkRuntimes } from './runtime-watch.js'
import { auditEvents } from './store/audit.js'
import { codexSettings } from './store/codex-settings.js'
import { runtimeWatch } from './store/runtime-watch.js'
import { userApi } from './test-api.js'

const pushed = vi.hoisted(() => [] as NotificationPayload[])
vi.mock(import('./notifications.js'), async (original) => ({
  ...(await original()),
  pushToEveryDevice: async (payload: NotificationPayload) => {
    pushed.push(payload)
    return Promise.resolve(1)
  },
}))

const PINNED = CODEX_PIN.version
const scratch = mkdtempSync(path.join(tmpdir(), 'seti-runtime-watch-'))
const { sendOk } = userApi(createApp())
const runtimes = async () => sendOk<RuntimesStatus>('GET', '/runtimes')

/** A codex program of the user's that reports `version`. */
function ownCodex(version: string): string {
  const program = path.join(scratch, `codex-${version}`)
  writeFileSync(program, `#!/bin/sh\necho "codex-cli ${version}"\n`)
  chmodSync(program, 0o755)
  return program
}

const failures = async () => (await auditEvents.ofSubject('system.runtime_failed', 'codex')).length

beforeEach(async () => {
  pushed.length = 0
  forgetVersions()
  await codexSettings.set(CODEX_SETTINGS_DEFAULTS)
})

afterAll(async () => {
  await codexSettings.set(CODEX_SETTINGS_DEFAULTS)
})

describe('a runtime that is on but cannot start', () => {
  it('reads as failing in the runtimes answer with its fix, and refuses a new agent with both', async () => {
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true, program: ownCodex('0.1.0') })
    const answer = await runtimes()
    expect(answer.failing).toEqual([
      {
        runtime: 'codex',
        reason: 'program',
        message: `The program you named reports 0.1.0; this Seti needs ${PINNED}`,
        fix: `Use Seti's own Codex ${PINNED}, or name a program of that version, in Settings, Runtimes.`,
        pinned: PINNED,
      },
    ])
    expect(answer.offers.map((offer) => offer.runtime)).not.toContain('codex')
    await expect(requireRuntime('codex', 'default')).rejects.toThrow(
      `Codex cannot start: The program you named reports 0.1.0; this Seti needs ${PINNED}. Use Seti's own Codex`,
    )
  })

  it('is never a fault while off', async () => {
    expect((await runtimes()).failing).toEqual([])
  })

  it('tells the user once, audited, and again only after it recovered and failed anew', async () => {
    const before = await failures()
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true, program: ownCodex('0.2.0') })
    await checkRuntimes()
    await checkRuntimes()
    expect(pushed).toEqual([
      {
        title: 'Codex cannot start',
        body: `The program you named reports 0.2.0; this Seti needs ${PINNED}. Use Seti's own Codex ${PINNED}, or name a program of that version, in Settings, Runtimes.`,
        tag: 'runtime-codex',
        url: '/#settings/runtimes',
        kind: 'runtime',
      },
    ])
    expect(await failures()).toBe(before + 1)

    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: false })
    await checkRuntimes()
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true, program: ownCodex('0.2.0') })
    await checkRuntimes()
    expect(pushed).toHaveLength(2)
  })

  it('says an upgrade moved the pin past the program the user named', async () => {
    await runtimeWatch.set('codex', { pinned: '0.0.1', failure: null }, new Date().toISOString())
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true, program: ownCodex('0.0.1') })
    await checkRuntimes()
    expect(pushed.map(({ title, body }) => ({ title, body }))).toEqual([
      {
        title: `Codex needs ${PINNED} after the upgrade`,
        body: `This Seti now needs Codex ${PINNED}, and the program you named reports 0.0.1, so Codex agents cannot start. Use Seti's own Codex ${PINNED}, or name a program of that version, in Settings, Runtimes.`,
      },
    ])
    expect(await runtimeWatch.get('codex')).toEqual({
      pinned: PINNED,
      failure: `The program you named reports 0.0.1; this Seti needs ${PINNED}`,
    })
  })
})
