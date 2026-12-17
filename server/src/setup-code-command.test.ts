import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { setupCodeCommand } from './setup-code-command.js'

const RELEASE = {
  version: '1.2.3',
  commit: 'a'.repeat(40),
  date: '2026-01-02T03:04:05+00:00',
  modApi: '1.0.0',
  schema: 1,
  repository: 'https://example.com/owner/seti',
}

const tree = (release: unknown): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-setup-command-'))
  if (release !== undefined) {
    fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify(release))
  }
  return dir
}

describe('setupCodeCommand', () => {
  it('names the seti command on an install unpacked from a release', () => {
    expect(setupCodeCommand(tree(RELEASE))).toBe('seti setup-code')
  })

  it('names pnpm in a clone, and where release.json is not a release', () => {
    expect(setupCodeCommand(tree(undefined))).toBe('pnpm setup-code')
    expect(setupCodeCommand(tree({ version: 'main' }))).toBe('pnpm setup-code')
  })
})
