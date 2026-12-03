import fs from 'node:fs'
import { customModelId, type StoredRuntime } from '@seti/shared'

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

/**
 * A file the private Seti reads a key from: one credential, an env file of KEY=value lines, or
 * an env file naming a custom endpoint by LLM_BASE_URL, LLM_MODEL and LLM_API_KEY.
 */
export type KeySource =
  | { from: 'credential'; key: ProviderKey; path: string }
  | { from: 'env-file'; path: string }
  | { from: 'endpoint-file'; path: string; contextK: number }

/** The custom endpoint a proof run adds, and the model id its agents start on. */
export const PROOF_ENDPOINT = 'proof'
export const PROOF_ENDPOINT_MODEL = customModelId(PROOF_ENDPOINT)

/** KEY=value lines of an env file only its owner can read. */
export function fromEnvFile(file: string): Map<string, string> {
  const { mode } = fs.statSync(file)
  if ((mode & 0o077) !== 0) {
    throw new Error(`${file} must be readable by its owner only (mode 600)`)
  }
  const found = new Map<string, string>()
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*"?([^"\s]+)"?\s*$/.exec(line)
    if (match?.[1] !== undefined && match[2] !== undefined) {
      found.set(match[1], match[2])
    }
  }
  return found
}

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
