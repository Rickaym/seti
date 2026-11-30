import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { connectionCreateInput, DEFAULT_PROFILE_ID, envFor } from '@seti/shared'
import { KEY_SOURCES_ENV, KEY_TARGETS, PROVIDER_KEYS, type KeySource, type ProviderKey } from './keys.js'

const READY_MS = 90_000
const POLL_MS = 500

/** KEY=value lines of an env file only its owner can read. */
function fromEnvFile(file: string): Map<string, string> {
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

function readKeys(sources: readonly KeySource[]): Map<ProviderKey, string> {
  const keys = new Map<ProviderKey, string>()
  for (const source of sources) {
    if (source.from === 'credential') {
      keys.set(source.key, fs.readFileSync(source.path, 'utf8').trim())
      continue
    }
    for (const [name, value] of fromEnvFile(source.path)) {
      const key = PROVIDER_KEYS.find((each) => each === name)
      if (key !== undefined) {
        keys.set(key, value)
      }
    }
  }
  return keys
}

/** Stores one key as its runtime's connection once the database is ready; true once it is there. */
async function storeOne(key: ProviderKey, value: string): Promise<boolean> {
  const { createConnection } = await import('../connections.js')
  const { connectionRows } = await import('../store/connections.js')
  const name = `proof_${key.toLowerCase()}`
  try {
    if ((await connectionRows.byName(name)) === undefined) {
      const { host, header } = KEY_TARGETS[key]
      await createConnection(
        connectionCreateInput.parse({
          name,
          kind: 'key',
          env: envFor(name),
          hosts: [host],
          header,
          values: { value },
          profile_ids: [DEFAULT_PROFILE_ID],
        }),
      )
    }
    process.stdout.write(`proof: ${key} stored as the connection ${name}\n`)
    return true
  } catch {
    return false
  }
}

async function store(keys: Map<ProviderKey, string>): Promise<void> {
  const deadline = Date.now() + READY_MS
  for (const [key, value] of keys) {
    while (!(await storeOne(key, value))) {
      if (Date.now() > deadline) {
        process.stdout.write(`proof: could not store ${key}\n`)
        break
      }
      await delay(POLL_MS)
    }
  }
}

/** Loaded only into a proof run's private Seti: stores the named key files as connections. */
const raw = process.env[KEY_SOURCES_ENV]
Reflect.deleteProperty(process.env, KEY_SOURCES_ENV)
if (raw !== undefined && raw !== '') {
  const keys = readKeys(JSON.parse(raw) as KeySource[])
  void store(keys)
}
