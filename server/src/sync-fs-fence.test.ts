import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const LISTS = /\.(readdirSync|opendirSync)\(/

const fence = z.object({ syncFsFence: z.function() })
const configs = z.array(z.object({ ignores: z.array(z.string()) }))

describe('the synchronous listing fence', () => {
  it('allows only files that still list a folder synchronously, so the list only shrinks', async () => {
    const { syncFsFence } = fence.parse(await import(path.join(ROOT, 'eslint', 'sync-fs-fence.js')))
    const allowed = (configs.parse(syncFsFence())[0]?.ignores ?? []).filter((glob) => !glob.includes('*'))
    expect(allowed.length).toBeGreaterThan(0)
    const stale = allowed.filter((file) => !LISTS.test(fs.readFileSync(path.join(ROOT, file), 'utf8')))
    expect(stale).toEqual([])
  })
})
