import { CODEX_MODELS, GEMINI_MODELS, type RuntimesStatus, type StoredRuntime } from '@seti/shared'
import { waitFor, type Api } from './api.js'
import type { Instance } from './instance.js'
import { KEY_TARGETS, PROVIDER_KEYS, type KeySource } from './keys.js'

const INSTALL_MS = 300_000
const KEY_MS = 900_000

/** Whether a runtime can start an agent, the models to record when it cannot, and why. */
interface KeyState {
  ready: boolean
  reason: string | null
  models: string[]
}

/** How long to wait for the owner to add a key, after telling them how. */
export interface KeyWait {
  ms: number
  tell: (runtime: StoredRuntime) => void
}

export const waitForKey = (instance: Instance): KeyWait => ({
  ms: KEY_MS,
  tell: (runtime) => {
    process.stdout.write(
      `Waiting up to ${String(KEY_MS / 60_000)} min for a ${runtime} key: open ${instance.origin}, sign in with ` +
        `the token in ${instance.tokenFile}, and add the key in Settings, Connections, in the default credential.\n`,
    )
  },
})

/** How long the private Seti may take to store a key it was handed. */
const STORE_MS = 120_000

/** A wait for the key the private Seti stores itself, when the run handed it one for `runtime`. */
export function keyedWait(keys: readonly KeySource[], runtime: StoredRuntime): KeyWait | null {
  const handed = keys.some(
    (source) =>
      source.from === 'env-file' ||
      (source.from === 'credential' &&
        PROVIDER_KEYS.some((key) => key === source.key && KEY_TARGETS[key].runtime === runtime)),
  )
  return handed ? { ms: STORE_MS, tell: () => undefined } : null
}

const KEYED_MODELS: Partial<Record<StoredRuntime, readonly string[]>> = { codex: CODEX_MODELS, gemini: GEMINI_MODELS }

const NO_KEY = 'no key connection on this machine; add one in Settings, Connections (docs/model-proof.md)'

type KeyedRuntime = 'codex' | 'gemini'

const isKeyed = (runtime: StoredRuntime): runtime is KeyedRuntime => KEYED_MODELS[runtime] !== undefined

/** The version a row records for the runtime. */
export function runtimeVersion(status: RuntimesStatus, runtime: StoredRuntime): string {
  if (runtime === 'claude') {
    return status.claude.version ?? 'unknown'
  }
  return runtime === 'codex' ? (status.codex.version ?? status.codex.pinned) : status.gemini.pinned
}

async function settled(client: Api, runtime: KeyedRuntime): Promise<RuntimesStatus[KeyedRuntime]> {
  return waitFor(`${runtime} to install`, INSTALL_MS, async () => {
    const status = (await client.get<RuntimesStatus>('/api/runtimes'))[runtime]
    return status.state === 'installing' || status.state === 'off' ? null : status
  })
}

/**
 * Turns a key runtime on in the private Seti when it holds a key, or the owner adds one while the
 * run waits; Claude Code is ready while the host's login is.
 */
export async function keyState(client: Api, runtime: StoredRuntime, wait: KeyWait | null): Promise<KeyState> {
  const status = await client.get<RuntimesStatus>('/api/runtimes')
  if (!isKeyed(runtime)) {
    const signedIn = status.claude.sign_in !== 'none'
    return {
      ready: signedIn,
      reason: signedIn ? null : 'Claude Code is not signed in here: run claude, then /login',
      models: [],
    }
  }
  const models = [...(KEYED_MODELS[runtime] ?? [])]
  if (status[runtime].keyed.length === 0 && wait === null) {
    return { ready: false, reason: NO_KEY, models }
  }
  await client.send('PUT', `/api/runtimes/${runtime}`, { enabled: true })
  let state = await settled(client, runtime)
  if (state.state === 'no_key' && wait !== null) {
    wait.tell(runtime)
    state = await waitFor(`a ${runtime} key`, wait.ms, async () => {
      const now = (await client.get<RuntimesStatus>('/api/runtimes'))[runtime]
      return now.state === 'no_key' ? null : now
    }).catch(() => state)
  }
  if (state.state === 'ready') {
    return { ready: true, reason: null, models }
  }
  const why = state.state === 'no_key' ? NO_KEY : `${runtime} ${state.state}: ${state.failure?.message ?? ''}`
  return { ready: false, reason: why.trim(), models }
}
