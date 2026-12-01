import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { probeInputs } from './probe-inputs.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-probe-inputs-'))
const home = path.join(root, 'claude-home')
const cwd = path.join(root, 'agent')
const extra = path.join(root, 'extra')
const plugin = path.join(root, 'plugin')
const setup = { plugins: [{ type: 'local' as const, path: plugin }], dirs: [extra] }

let tick = 0
/** Writes a file with a change time no earlier write had, so the fingerprint can tell them apart. */
function write(file: string, text = 'x'): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  tick += 1
  const at = new Date(Date.UTC(2026, 0, 1) + tick * 1000)
  fs.utimesSync(file, at, at)
}

const now = () => probeInputs(cwd, setup, home)

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('the fingerprint of what a probe lists', () => {
  it('stays the same while nothing changes', () => {
    write(path.join(home, 'skills', 'old', 'SKILL.md'))
    expect(now()).toBe(now())
  })

  it.each([
    ['a new skill of the user', () => path.join(home, 'skills', 'write-slack-message', 'SKILL.md')],
    ['an edited skill of the user', () => path.join(home, 'skills', 'old', 'SKILL.md')],
    ['a new command of the user', () => path.join(home, 'commands', 'deploy.md')],
    ["a new skill in the agent's folder", () => path.join(cwd, '.claude', 'skills', 'local', 'SKILL.md')],
    ["a new command in the agent's folder", () => path.join(cwd, '.claude', 'commands', 'ship.md')],
    ['a new skill in a further folder', () => path.join(extra, '.claude', 'skills', 'hiring', 'SKILL.md')],
    ['a new skill of a plugin', () => path.join(plugin, 'skills', 'notes', 'SKILL.md')],
    ["a change to the user's settings", () => path.join(home, 'settings.json')],
    ["a change to the folder's tool servers", () => path.join(cwd, '.mcp.json')],
  ])('changes with %s', (_what, file) => {
    const before = now()
    write(file())
    expect(now()).not.toBe(before)
  })

  it('changes with the plugins and further folders themselves', () => {
    const before = now()
    expect(probeInputs(cwd, { plugins: [], dirs: [extra] }, home)).not.toBe(before)
    expect(probeInputs(cwd, { ...setup, dirs: [] }, home)).not.toBe(before)
  })

  it("looks no deeper than a skill's SKILL.md", () => {
    const before = now()
    write(path.join(home, 'skills', 'old', 'references', 'notes.md'))
    expect(now()).toBe(before)
  })
})
