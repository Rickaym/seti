import { describe, expect, it } from 'vitest'
import { MOD_DOCUMENT_MAX, MOD_DOCUMENTS_TOTAL_MAX, ModDocumentFull, modDocuments } from './mod-documents.js'

const mod = () => `docs-test-${crypto.randomUUID().slice(0, 8)}`

describe("a mod's documents", () => {
  it('keeps text by key, lists without text and deletes', async () => {
    const id = mod()
    const hash = await modDocuments.put(id, 'scene/a', '{"elements":[]}')
    await modDocuments.put(id, 'card/a', '{"name":"A"}')
    const got = await modDocuments.get(id, 'scene/a')
    expect(got).toMatchObject({ key: 'scene/a', text: '{"elements":[]}', bytes: 15, hash })
    expect((await modDocuments.list(id, 'scene/')).map((meta) => meta.key)).toEqual(['scene/a'])
    expect(Object.keys((await modDocuments.list(id, 'card/'))[0] ?? {})).not.toContain('text')
    await modDocuments.delete(id, 'scene/a')
    expect(await modDocuments.get(id, 'scene/a')).toBeNull()
    expect(await modDocuments.get(mod(), 'card/a')).toBeNull()
  })

  it('writes only over the version it was given, and creates only what is not there', async () => {
    const id = mod()
    const first = await modDocuments.put(id, 'k', 'one', null)
    expect(first).not.toBeNull()
    expect(await modDocuments.put(id, 'k', 'again', null)).toBeNull()
    expect(await modDocuments.put(id, 'k', 'two', 'stale')).toBeNull()
    const second = await modDocuments.put(id, 'k', 'two', first)
    expect(second).not.toBeNull()
    expect((await modDocuments.get(id, 'k'))?.text).toBe('two')
    expect(await modDocuments.put(id, 'k', 'three')).not.toBeNull()
  })

  it('refuses a document over its limit, saying the size and the limit', async () => {
    const id = mod()
    const big = 'x'.repeat(MOD_DOCUMENT_MAX + 1)
    await expect(modDocuments.put(id, 'big', big)).rejects.toThrow(
      new ModDocumentFull('It is 4 MB, and one is kept up to 4 MB'),
    )
    expect(await modDocuments.get(id, 'big')).toBeNull()
  })

  it("refuses a write that takes the mod's documents past its quota", async () => {
    const id = mod()
    const full = 'x'.repeat(MOD_DOCUMENT_MAX)
    const count = MOD_DOCUMENTS_TOTAL_MAX / MOD_DOCUMENT_MAX
    for (let n = 0; n < count; n += 1) {
      await modDocuments.put(id, `d${String(n)}`, full)
    }
    await expect(modDocuments.put(id, 'one-more', 'x')).rejects.toThrow('All of them together are kept up to 64 MB')
    expect(await modDocuments.put(id, 'd0', 'small now')).not.toBeNull()
    for (let n = 0; n < count; n += 1) {
      await modDocuments.delete(id, `d${String(n)}`)
    }
  })
})
