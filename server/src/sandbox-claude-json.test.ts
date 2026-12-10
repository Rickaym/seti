import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sandboxClaudeJson, sandboxGap } from './sandbox-claude-json.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-claude-json-'))
const KEY = ['q7Hk29', 'xLmP4v', 'R8sT1w', 'Z6yB3n'].join('')

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const compact = { type: 'http', url: 'https://staging.example.com/api/mcp?mode=compact' }
const keyed = { type: 'http', url: `https://keyed.example.com/mcp?api_key=${KEY}` }
const random = { type: 'http', url: `https://random.example.com/mcp?workspace=${KEY}` }

function written(signedIn: string[]): string {
  const file = path.join(dir, `signed-in-${String(signedIn.length)}.json`)
  sandboxClaudeJson({ mcpServers: { compact, keyed, random } }, file, { signedIn: new Set(signedIn), projects: [] })
  return fs.readFileSync(file, 'utf8')
}

const serversOf = (text: string) => (JSON.parse(text) as { mcpServers: Record<string, unknown> }).mcpServers

describe('a server URL with a query in the sandbox', () => {
  it('keeps a harmless query, and keeps out one that can carry a key even when the host signed in', () => {
    expect(serversOf(written([]))).toEqual({ compact })
    const signedIn = written(['compact', 'keyed', 'random'])
    expect(serversOf(signedIn)).toEqual({ compact })
    expect(signedIn).not.toContain(KEY)
  })

  it('says why a server is left out, naming the parameter and never its value', () => {
    const named = sandboxGap('keyed', keyed, new Set(['keyed']))
    expect(named).toEqual({
      reason: expect.stringContaining('query parameter api_key in its URL can carry a key') as unknown,
      signIn: false,
    })
    const valued = sandboxGap('random', random, new Set())
    expect(valued?.reason).toContain('The value of the query parameter workspace')
    expect(JSON.stringify([named, valued])).not.toContain(KEY)
    expect(sandboxGap('compact', compact, new Set())).toBeNull()
  })

  it('asks for a sign-in only where one lets a keyed server in', () => {
    const headed = { type: 'http', url: 'https://h.example.com/mcp', headers: { authorization: 'Bearer k' } }
    expect(sandboxGap('headed', headed, new Set())?.signIn).toBe(true)
    expect(sandboxGap('headed', headed, new Set(['headed']))).toBeNull()
    expect(sandboxGap('headed', headed, new Set(), (host) => host === 'h.example.com')).toBeNull()
    expect(sandboxGap('env', { type: 'stdio', command: 'x', env: { K: 'v' } }, new Set())?.signIn).toBe(false)
  })
})
