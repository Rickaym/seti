import { describe, expect, it } from 'vitest'
import { credentialSource, KEY_TARGETS } from './keys.js'

describe('proof keys', () => {
  it("names a key by the live service's credential name and keeps the path as given", () => {
    expect(credentialSource('openai-api-key:/srv/creds/openai-api-key')).toEqual({
      from: 'credential',
      key: 'OPENAI_API_KEY',
      path: '/srv/creds/openai-api-key',
    })
    expect(credentialSource('gemini-api-key:/k')).toMatchObject({ key: 'GEMINI_API_KEY' })
  })

  it('refuses a credential that is no provider key, or no path', () => {
    expect(() => credentialSource('secret-key:/srv/creds/secret-key')).toThrow(/openai-api-key/)
    expect(() => credentialSource('openai-api-key')).toThrow(/<name>:<path>/)
  })

  it("adds each key only on its provider's host", () => {
    expect(KEY_TARGETS.OPENAI_API_KEY).toMatchObject({ runtime: 'codex', host: 'api.openai.com' })
    expect(KEY_TARGETS.GEMINI_API_KEY).toMatchObject({ runtime: 'gemini', host: 'generativelanguage.googleapis.com' })
  })
})
