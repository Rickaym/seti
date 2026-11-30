import type { StoredRuntime } from '@seti/shared'

/** The environment variable that hands the private Seti the key files, by path only. */
export const KEY_SOURCES_ENV = 'SETI_PROVE_KEYS'

export const PROVIDER_KEYS = ['OPENAI_API_KEY', 'GEMINI_API_KEY'] as const
export type ProviderKey = (typeof PROVIDER_KEYS)[number]

/** Where each key goes: the runtime it serves, the host and the header Seti's proxy adds. */
export const KEY_TARGETS: Record<
  ProviderKey,
  { runtime: StoredRuntime; host: string; header: { name: string; template: string } }
> = {
  OPENAI_API_KEY: {
    runtime: 'codex',
    host: 'api.openai.com',
    header: { name: 'authorization', template: 'Bearer {{value}}' },
  },
  GEMINI_API_KEY: {
    runtime: 'gemini',
    host: 'generativelanguage.googleapis.com',
    header: { name: 'x-goog-api-key', template: '{{value}}' },
  },
}

/** A file the private Seti reads a key from: one credential, or an env file of KEY=value lines. */
export type KeySource = { from: 'credential'; key: ProviderKey; path: string } | { from: 'env-file'; path: string }

/** `openai-api-key:<path>`, as a credential file of the live service is named, to its source. */
export function credentialSource(option: string): KeySource {
  const at = option.indexOf(':')
  const name = option.slice(0, at).toUpperCase().replaceAll('-', '_')
  const key = PROVIDER_KEYS.find((each) => each === name)
  if (at < 1 || key === undefined) {
    throw new Error(`--key-from-credential takes <name>:<path>, with the name one of openai-api-key, gemini-api-key`)
  }
  return { from: 'credential', key, path: option.slice(at + 1) }
}
