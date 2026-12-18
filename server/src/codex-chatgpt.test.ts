import { describe, expect, it } from 'vitest'
import { chatgptHostsFor } from './codex-chatgpt.js'

describe("Codex agents on the user's ChatGPT sign-in", () => {
  it('reach its model backend and refresh only while the sign-in exists, on Codex, without an endpoint', () => {
    const login = '/seti/codex-chatgpt/auth.json'
    const codex = { runtime: 'codex', model: null } as const
    expect(chatgptHostsFor(codex, login)).toEqual(['chatgpt.com', 'auth.openai.com'])
    expect(chatgptHostsFor(codex, null)).toEqual([])
    expect(chatgptHostsFor({ runtime: 'claude', model: null }, login)).toEqual([])
    expect(chatgptHostsFor({ runtime: 'codex', model: 'custom:local' }, login)).toEqual([])
  })
})
