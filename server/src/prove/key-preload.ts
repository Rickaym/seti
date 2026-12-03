import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { connectionCreateInput, DEFAULT_PROFILE_ID, envFor, modelEndpointInput } from '@seti/shared'
import {
  fromEnvFile,
  KEY_SOURCES_ENV,
  KEY_TARGETS,
  PROOF_ENDPOINT,
  PROVIDER_KEYS,
  type KeySource,
  type ProviderKey,
} from './keys.js'

const READY_MS = 90_000
const POLL_MS = 500

function readKeys(sources: readonly KeySource[]): Map<ProviderKey, string> {
  const keys = new Map<ProviderKey, string>()
  for (const source of sources) {
    if (source.from === 'credential') {
      keys.set(source.key, fs.readFileSync(source.path, 'utf8').trim())
      continue
    }
    if (source.from === 'endpoint-file') {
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

/** Adds the custom endpoint an env file names once the database is ready; true once it is there. */
async function storeEndpointOnce(source: Extract<KeySource, { from: 'endpoint-file' }>): Promise<boolean> {
  const { addEndpoint } = await import('../model-endpoints.js')
  const { endpointRows } = await import('../store/model-endpoints.js')
  const values = fromEnvFile(source.path)
  const input = modelEndpointInput.safeParse({
    name: PROOF_ENDPOINT,
    base_url: values.get('LLM_BASE_URL'),
    model: values.get('LLM_MODEL'),
    key: values.get('LLM_API_KEY'),
    context_k: source.contextK,
  })
  if (!input.success) {
    process.stdout.write(`proof: the endpoint file is not usable: ${input.error.issues[0]?.message ?? ''}\n`)
    return true
  }
  try {
    if ((await endpointRows.byName(PROOF_ENDPOINT)) === undefined) {
      await addEndpoint(input.data)
    }
    process.stdout.write(`proof: the endpoint file is stored as the custom endpoint ${PROOF_ENDPOINT}\n`)
    return true
  } catch {
    return false
  }
}

async function storeEndpoints(sources: readonly KeySource[]): Promise<void> {
  const deadline = Date.now() + READY_MS
  for (const source of sources) {
    while (source.from === 'endpoint-file' && !(await storeEndpointOnce(source))) {
      if (Date.now() > deadline) {
        process.stdout.write('proof: could not store the endpoint\n')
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
  const sources = JSON.parse(raw) as KeySource[]
  void store(readKeys(sources)).then(async () => storeEndpoints(sources))
}
