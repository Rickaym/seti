import { describe, expect, it, vi } from 'vitest'
import { asMod } from '../access.js'
import { recordRunningVersion } from '../changelog.js'
import { startUpdateCheck } from '../update-check.js'
import { versionApi } from './version.js'

vi.mock('../changelog.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  recordRunningVersion: vi.fn(async () => Promise.resolve()),
}))
vi.mock('../update-check.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startUpdateCheck: vi.fn(),
}))

const asWhatsNew = async <T>(fn: () => Promise<T>) => asMod({ id: 'whats-new', grants: ['seti.version'] }, fn)

describe('starting the seti.version capability', () => {
  it('runs once per process, however often a mod calls it', async () => {
    const version = versionApi(asWhatsNew, '/srv/seti-start-once')
    await version.start()
    await version.start()
    await versionApi(asWhatsNew, '/srv/seti-start-once').start()
    expect(recordRunningVersion).toHaveBeenCalledTimes(1)
    expect(startUpdateCheck).toHaveBeenCalledTimes(1)
    await versionApi(asWhatsNew, '/srv/seti-other-checkout').start()
    expect(startUpdateCheck).toHaveBeenCalledTimes(2)
  })
})
