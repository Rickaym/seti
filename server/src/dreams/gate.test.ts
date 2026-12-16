import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { claudeToolCall, type DreamReport } from '@seti/shared'
import { afterAll, describe, expect, it } from 'vitest'
import { sensitiveKeys } from '../sensitive.js'
import { denialKind, dreamGate, type DreamPlaces } from './gate.js'
import { dreamTools } from './tools.js'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-dream-gate-')))
const cwd = path.join(root, 'work')
const memory = path.join(root, 'home', '.claude', 'projects', 'work', 'memory')
const night = path.join(root, 'workspace', 'dreams', '2026-11-23')
for (const dir of [cwd, memory, night]) {
  fs.mkdirSync(dir, { recursive: true })
}
fs.writeFileSync(path.join(memory, 'MEMORY.md'), '- one\n')
fs.writeFileSync(path.join(memory, 'blob.bin'), Buffer.from([0, 1, 2]))

const places: DreamPlaces = {
  cwd,
  home: path.join(root, 'home'),
  readable: [cwd, memory, path.dirname(path.dirname(night))],
  memory,
  night,
}

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const gate = async (name: string, input: Record<string, unknown>) =>
  dreamGate(claudeToolCall('call', name, input), places, memory)

const TOKEN = `ghp_${'Z9y8'.repeat(9)}`

describe('dreamGate', () => {
  it('allows reading and searching anywhere the sandbox shows', async () => {
    expect(await gate('Read', { file_path: '/etc/hostname' })).toBeNull()
    expect(await gate('Grep', { pattern: 'x', path: cwd })).toBeNull()
    expect(await gate('Glob', { pattern: '**/*.md' })).toBeNull()
  })

  it('allows writes to the memory and night folders only', async () => {
    expect(
      await gate('Write', { file_path: path.join(memory, 'topics', 'git.md'), content: '- rebase first\n' }),
    ).toBeNull()
    expect(
      await gate('Edit', { file_path: path.join(memory, 'MEMORY.md'), old_string: 'one', new_string: 'two' }),
    ).toBeNull()
    expect(await gate('Write', { file_path: path.join(night, 'notes.md'), content: 'x' })).toBeNull()
    expect(await gate('Write', { file_path: path.join(cwd, 'README.md'), content: 'x' })).toMatch(
      /only its memory folder/,
    )
    expect(await gate('Write', { file_path: path.join(memory, '..', 'x.jsonl'), content: 'x' })).toMatch(
      /only its memory/,
    )
    expect(await gate('Write', { file_path: path.join(memory, '.consolidate-lock'), content: '1' })).toMatch(/hidden/)
    expect(await gate('Write', { file_path: path.join(memory, 'blob.bin'), content: 'x' })).toMatch(/not text/)
  })

  it('refuses a memory line with a contact, a secret or a credential path, but not one already there', async () => {
    const file = path.join(memory, 'contacts.md')
    fs.writeFileSync(file, '- ask ops@example.com first\n')
    const phone = await gate('Write', {
      file_path: file,
      content: '- ask ops@example.com first\n- call +44 20 7946 0958\n',
    })
    expect(phone).toMatch(/^Memory never keeps .*holding: phone number\. Write the line without it/)
    expect(denialKind(phone ?? '')).toBe('sensitive')
    expect(phone).not.toContain('7946')
    const edit = { file_path: file, old_string: 'first', new_string: 'first\n- token in ~/.config/gh-token' }
    expect(await gate('Edit', edit)).toMatch(/holding: credential path\./)
    expect(
      await gate('Write', { file_path: file, content: '- ask ops@example.com first\n- rebase daily\n' }),
    ).toBeNull()
    expect(
      await gate('Edit', { file_path: file, old_string: 'ask ops@example.com', new_string: 'ask ops@example.com' }),
    ).toBeNull()
  })

  it('lets a dream move, merge or re-tag a value memory held before it, and refuses a new one', async () => {
    const known = sensitiveKeys('- Ahmet (vendor): +90 533 444 55 66\n- ask ops@example.com first\n')
    const held = { ...places, known }
    const write = async (file: string, content: string) =>
      dreamGate(claudeToolCall('call', 'Write', { file_path: path.join(memory, file), content }), held, memory)
    expect(await write('vendors.md', '- Ahmet (vendor): +90 533 444 55 66\n')).toBeNull()
    expect(await write('vendors.md', '- Ahmet, our vendor: +90 533 444 55 66 [user 2026-12-01]\n')).toBeNull()
    expect(await write('vendors.md', '- Ahmet +90 533 444 55 66 or ops@example.com\n')).toBeNull()
    expect(await write('vendors.md', '- Ahmet +90 533 444 55 67\n')).toMatch(/holding: phone number\./)
  })

  it('refuses a write that carries a credential, in Write, Edit and MultiEdit', async () => {
    const file = path.join(memory, 'MEMORY.md')
    expect(await gate('Write', { file_path: file, content: `- token ${TOKEN}` })).toMatch(/credential/)
    expect(await gate('Edit', { file_path: file, old_string: 'one', new_string: TOKEN })).toMatch(/credential/)
    const edits = [
      { old_string: 'one', new_string: 'two' },
      { old_string: 'two', new_string: TOKEN },
    ]
    expect(await gate('MultiEdit', { file_path: file, edits })).toMatch(/credential/)
  })

  it('refuses a write that takes the memory folder past its limit', async () => {
    const big = 'x'.repeat(600 * 1024)
    expect(await gate('Write', { file_path: path.join(memory, 'big.md'), content: big })).toMatch(/limit/)
  })

  it('runs only shell lines that read', async () => {
    expect(await gate('Bash', { command: `ls -la ${cwd}` })).toBeNull()
    expect(await gate('Bash', { command: 'git status' })).toBeNull()
    expect(await gate('Bash', { command: `git -C ${cwd} log --oneline -5` })).toBeNull()
    expect(await gate('Bash', { command: 'git worktree list --porcelain' })).toBeNull()
    expect(await gate('Bash', { command: 'git branch --list -vv' })).toBeNull()
    for (const command of [
      `rm -rf ${cwd}`,
      'git clean -fdx',
      'git branch -D old',
      'git push',
      `git -C /etc status`,
      `cat ${cwd}/a > ${memory}/b`,
      'curl https://example.com',
      'find . -delete',
      'python3 -c "print(1)"',
    ]) {
      expect(await gate('Bash', { command }), command).toMatch(/only commands that read/)
    }
  })

  it('refuses every other tool by name, its own report aside', async () => {
    expect(await gate('mcp__dream__dream_report', { summary: 'x' })).toBeNull()
    expect(await gate('mcp__seti__post_team_chat', {})).toMatch(/no tool servers/)
    for (const name of ['WebFetch', 'WebSearch', 'Agent', 'Task', 'AskUserQuestion', 'TodoWrite', 'NotebookEdit']) {
      expect(
        await gate(name, { url: 'https://example.com', notebook_path: path.join(cwd, 'a.ipynb') }),
        name,
      ).not.toBeNull()
    }
    expect(await gate('ToolSearch', { query: 'slack' })).toMatch(/no tools to search/)
  })
})

describe('denialKind', () => {
  it('names the kind of each refusal without its call', async () => {
    const big = 'x'.repeat(600 * 1024)
    const refusals: [string | null, string][] = [
      [await gate('Bash', { command: `wc -l ${memory}/*.md` }), 'shell'],
      [await gate('Bash', { command: `git -C ${cwd} status 2>/dev/null` }), 'shell'],
      [await gate('Write', { file_path: path.join(cwd, 'README.md'), content: 'x' }), 'write_outside'],
      [await gate('Write', { file_path: path.join(memory, '.consolidate-lock'), content: '1' }), 'hidden'],
      [await gate('Write', { file_path: path.join(memory, 'MEMORY.md'), content: TOKEN }), 'credential'],
      [await gate('Write', { file_path: path.join(memory, 'blob.bin'), content: 'x' }), 'not_text'],
      [await gate('Write', { file_path: path.join(memory, 'big.md'), content: big }), 'memory_limit'],
      [await gate('Agent', { prompt: 'x' }), 'tool'],
      [await gate('mcp__seti__post_team_chat', {}), 'tool'],
    ]
    for (const [refusal, kind] of refusals) {
      expect(denialKind(refusal ?? ''), kind).toBe(kind)
    }
  })
})

describe('dream_report', () => {
  it('stores the report redacted, and refuses one out of shape', async () => {
    const stored: DreamReport[] = []
    const [tool] = dreamTools(async (report) => {
      stored.push(report)
      return Promise.resolve()
    })
    expect(await tool?.call({ summary: `Tidied memory; key was ${TOKEN}`, tidied: ['Merged two git notes'] })).toMatch(
      /Stored/,
    )
    expect(stored[0]?.summary).not.toContain(TOKEN)
    expect(stored[0]).toMatchObject({ tidied: ['Merged two git notes'], found: [], nothing_to_do: false })
    expect(await tool?.call({ summary: 'x', asks: ['Keep the old notes?'] })).toMatch(/Not stored/)
    expect(stored).toHaveLength(1)
  })
})
