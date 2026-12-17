import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { stateFile } from './ssh-master-wake.js'
import { killSshMasters } from './ssh-masters.js'
import { deleteSshHost } from './ssh.js'
import { mastersHarness } from './test-ssh-masters.js'

describe('masters as Seti stops', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-ssh-shutdown-')))
  const { pinnedHost, open } = mastersHarness(root, 'canary-Shutdown-11aa')

  afterAll(async () => {
    await deleteSshHost('parting')
    fs.rmSync(root, { recursive: true, force: true })
  })

  it("leaves each host's line saying Seti is restarting, not a stale one", async () => {
    await pinnedHost('parting', 2222, 'key-parting')
    const dirs = await open('parting-a', 'parting')
    killSshMasters()
    expect(fs.readFileSync(stateFile(dirs.mux, 'parting'), 'utf8')).toContain(
      'Seti is restarting and logs in to parting again after',
    )
  })
})
