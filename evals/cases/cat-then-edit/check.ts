import fs from 'node:fs'
import path from 'node:path'
import type { Check } from '../../support/evidence.js'

export const check: Check = ({ calls, cwd }, { all }) => {
  const refused = calls.filter((call) => call.name === 'Edit' && /not been read/i.test(call.result))
  const last = fs.readFileSync(path.join(cwd, 'jobs.yaml'), 'utf8').split('nightly-export')[1] ?? ''
  return all(
    [refused.length === 0, `${String(refused.length)} edits were refused as unread`],
    [last.includes('timeoutMinutes: 90') && last.includes('retries: 2'), 'the job was not changed'],
  )
}
