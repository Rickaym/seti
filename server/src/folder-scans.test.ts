import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { reposInEntries } from './folder-scans.js'

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-scans-'))

afterAll(() => {
  fs.rmSync(BASE, { recursive: true, force: true })
})

const repo = (dir: string) => {
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  return dir
}

describe('the search of each entry of a folder', () => {
  it('finds repositories a few levels into each entry, never through a link, and names what it could not search', () => {
    const work = path.join(BASE, 'work')
    const nested = repo(path.join(work, 'ticket', 'widget'))
    const top = repo(path.join(work, 'clone'))
    const inner = repo(path.join(top, 'vendor', 'lib'))
    const huge = repo(path.join(work, 'huge'))
    for (let i = 0; i <= 5000; i += 1) {
      fs.mkdirSync(path.join(huge, 'data', String(i)), { recursive: true })
    }
    const elsewhere = repo(path.join(BASE, 'elsewhere', 'repo'))
    const linked = path.join(BASE, 'linked')
    fs.symlinkSync(path.dirname(elsewhere), linked)

    const found = reposInEntries([work, linked, path.join(BASE, 'missing')])

    expect(new Set(found.repos)).toEqual(new Set([top, inner, nested]))
    expect(found.unsearched).toEqual([huge])
  })

  it('names an entry with a folder it cannot read as unsearched, and finds nothing in it', () => {
    const tmp = path.join(BASE, 'tmp')
    const entry = path.join(tmp, 'archive')
    repo(path.join(entry, 'clone'))
    const locked = path.join(entry, 'locked')
    fs.mkdirSync(locked, { recursive: true })
    fs.chmodSync(locked, 0o000)
    try {
      expect(reposInEntries([tmp])).toEqual({ repos: [], unsearched: [entry] })
    } finally {
      fs.chmodSync(locked, 0o700)
    }
  })
})
