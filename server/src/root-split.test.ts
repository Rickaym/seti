import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FULL_CAPS, walkSize } from './dir-size.js'
import { ROOT_SPLIT } from './root-split.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'root-split-'))

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

function write(rel: string, bytes: number): string {
  const file = path.join(ROOT, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x'.repeat(bytes))
  return file
}

describe('the walk of an agent root', () => {
  it('counts a hard link once, splits off what is rebuildable and names the biggest folders', async () => {
    const stored = write('rw/home/.local/share/pnpm/store/v10/files/ab/left-pad', 40_000)
    for (const clone of ['one', 'two']) {
      fs.mkdirSync(path.join(ROOT, 'rw/work', clone, 'node_modules/left-pad'), { recursive: true })
      fs.linkSync(stored, path.join(ROOT, 'rw/work', clone, 'node_modules/left-pad/index.js'))
    }
    write('rw/work/one/src/index.ts', 3000)
    write('rw/work/two/src/index.ts', 1000)
    write('rw/tmp/build-123/out.bin', 20_000)
    write('rw/home/.config/tool.json', 500)
    write('files/notes.md', 700)
    write('run/env', 100)

    const walked = await walkSize(ROOT, { ...FULL_CAPS, split: ROOT_SPLIT })

    expect(walked.size).toMatchObject({ bytes: 65_300, files: 7, capped: false })
    expect(walked.split?.rebuildable_bytes).toBe(60_000)
    const biggest = new Map(walked.split?.biggest)
    expect(biggest.size).toBe(3)
    expect(biggest.get('rw/tmp/build-123')).toBe(20_000)
    const linkedIn = [...biggest].filter(([, bytes]) => bytes >= 40_000)
    expect(linkedIn).toHaveLength(1)
    expect([
      ['rw/home', 40_500],
      ['rw/work/one', 43_000],
      ['rw/work/two', 41_000],
    ]).toContainEqual(linkedIn[0])
  })

  it('splits nothing unless asked', async () => {
    expect((await walkSize(ROOT)).split).toBeNull()
  })
})
