import {
  customEndpointName,
  DEFAULT_PROFILE_ID,
  PROVIDERS,
  providerOf,
  runtimeFix,
  type CodexSettings,
  type CodexSettingsInput,
  type CodexStatus,
  type StoredRuntime,
} from '@seti/shared'
import { audit } from './audit.js'
import { signingIn } from './codex-account.js'
import { codexChatgptLogin } from './codex-chatgpt.js'
import { redecideWaitingCodexCalls } from './codex-decide.js'
import { copyState, followSettings, installCodex, type CodexInstallFailure } from './codex-install.js'
import { activeCodexLogin, loginNames } from './codex-logins.js'
import { CODEX_PIN } from './codex-pin.js'
import { refuseUnprovenDefault } from './default-models.js'
import { refuseAgent } from './ea-guard.js'
import { geminiEntry, requireGemini } from './gemini-status.js'
import { HttpError } from './http.js'
import { forgetVersions, programVersion } from './program-version.js'
import { credentialHasKey, keyedCredentials, keyOutsideDefault } from './provider-key.js'
import { codexSettings } from './store/codex-settings.js'

/** The Codex version this Seti is built and tested against. */
const PINNED = CODEX_PIN.version

/** Where the program agents start leaves Codex, before any key counts. */
type ProgramNow =
  | { state: 'off' | 'installing'; version: null; program: null }
  | { state: 'failed'; version: string | null; program: null; failure: CodexInstallFailure }
  | { state: 'runs'; version: string; program: string }

/** The program the user named in place of Seti's copy, checked to report the pinned version. */
async function ownProgram(program: string): Promise<ProgramNow> {
  const version = await programVersion(program)
  if (version === PINNED) {
    return { state: 'runs', version, program }
  }
  const message =
    version === null
      ? `The program you named, ${program}, is not there or does not run`
      : `The program you named reports ${version}; this Seti needs ${PINNED}`
  return { state: 'failed', version, program: null, failure: { reason: 'program', message } }
}

/** The program new Codex agents start and where it stands, from the settings. */
async function programNow(settings: CodexSettings): Promise<ProgramNow> {
  if (!settings.enabled) {
    return { state: 'off', version: null, program: null }
  }
  if (settings.program !== null) {
    return ownProgram(settings.program)
  }
  const copy = await copyState()
  if (copy.state === 'ready') {
    return { state: 'runs', version: PINNED, program: copy.program }
  }
  return copy.state === 'installing'
    ? { state: 'installing', version: null, program: null }
    : { state: 'failed', version: null, program: null, failure: copy.failure }
}

/** The program a new Codex process starts, or null while Codex is off, installing or failed. */
export async function codexProgram(waitForCheck = false): Promise<string | null> {
  const settings = await codexSettings.get()
  const now = waitForCheck ? await settledProgram(settings, INSTALL_WAIT_MS) : await programNow(settings)
  if (waitForCheck && now.state === 'installing') {
    throw new Error(whyNot(now))
  }
  return now.program
}

/**
 * Where Codex stands: off, installing, failed with its reason, or whether the default credential,
 * which new agents from the start page get, holds an OpenAI key.
 */
export async function codexStatus(): Promise<CodexStatus> {
  const settings = await codexSettings.get()
  const now = await programNow(settings)
  const keyed = await keyedCredentials(providerOf('codex'))
  const activeLogin = await activeCodexLogin(DEFAULT_PROFILE_ID)
  const account = activeLogin === null ? 'disconnected' : 'connected'
  const ready =
    (activeLogin !== null && settings.program === null) ||
    keyed.includes(DEFAULT_PROFILE_ID) ||
    codexChatgptLogin() !== null
      ? 'ready'
      : 'no_key'
  return {
    state: now.state === 'runs' ? ready : now.state,
    failure: now.state === 'failed' ? now.failure : null,
    version: now.version,
    pinned: PINNED,
    binary: now.program,
    settings,
    keyed,
    activeLogin,
    account: signingIn() ? 'pending' : account,
    logins: await loginNames(),
    keyElsewhere: keyed.includes(DEFAULT_PROFILE_ID) ? null : await keyOutsideDefault(providerOf('codex')),
    pricesAsOf: PROVIDERS.openai.prices.asOf,
  }
}

function missingCodexKey(profileId: string, managed: boolean): string {
  const message =
    "The agent's credential has no OpenAI key. In Connections, assign this credential an OpenAI connection with a saved header key for api.openai.com."
  if (profileId !== DEFAULT_PROFILE_ID) {
    return `${message} ChatGPT logins saved in Seti apply only to the Default credential. Switching credentials also changes agent access.`
  }
  return managed
    ? `${message} You can also sign in to ChatGPT in the Codex settings.`
    : `${message} To use a saved ChatGPT login, select the Seti-managed Codex program.`
}

/** Why a new Codex agent cannot start now, as the agent and the user read it. */
function whyNot(now: Exclude<ProgramNow, { state: 'runs' }>): string {
  if (now.state === 'off') {
    return 'Codex is off on this Seti; the user turns it on in Settings, Runtimes'
  }
  return now.state === 'failed'
    ? `Codex cannot start: ${now.failure.message}. ${runtimeFix('codex', now.failure.reason, PINNED)}`
    : 'Codex is still installing on this Seti; try again in a minute'
}

/** How long a process waits for Codex's check after Seti starts, before it refuses. */
const INSTALL_WAIT_MS = 90_000

const INSTALL_POLL_MS = 500

/** Codex's state once its check settles, waiting while it installs, as after every restart. */
async function settledProgram(settings: CodexSettings, waitMs: number): Promise<ProgramNow> {
  const until = Date.now() + waitMs
  let now = await programNow(settings)
  while (now.state === 'installing' && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, INSTALL_POLL_MS))
    now = await programNow(settings)
  }
  return now
}

/**
 * The program a Codex agent's process starts, or a refusal saying why there is none; a turn
 * resumed while Seti checks Codex after a restart waits for the check instead of failing.
 */
export async function requireCodexProgram(settings: CodexSettings, waitMs = INSTALL_WAIT_MS): Promise<string> {
  const now = await settledProgram(settings, waitMs)
  if (now.state !== 'runs') {
    throw new Error(whyNot(now))
  }
  return now.program
}

/** The program a new process of the runtime starts where Seti installs it, else null. */
export async function runtimeProgram(runtime: StoredRuntime): Promise<string | null> {
  switch (runtime) {
    case 'codex':
      return codexProgram()
    case 'gemini':
      return geminiEntry()
    case 'claude':
      return null
  }
}

/**
 * Refuses a new agent on a runtime that cannot start one now, or on a credential without its key;
 * a model on a custom endpoint carries its own key, and the user's ChatGPT sign-in replaces it.
 */
export async function requireRuntime(runtime: StoredRuntime, profileId: string, model?: string | null): Promise<void> {
  if (runtime === 'gemini') {
    return requireGemini(profileId)
  }
  if (runtime !== 'codex') {
    return
  }
  const settings = await codexSettings.get()
  const now = await programNow(settings)
  if (now.state !== 'runs') {
    throw new HttpError(409, whyNot(now))
  }
  const keyless =
    (settings.program === null && (await activeCodexLogin(profileId)) !== null) ||
    customEndpointName(model) !== null ||
    codexChatgptLogin() !== null
  if (!keyless && !(await credentialHasKey(providerOf('codex'), profileId))) {
    throw new HttpError(409, missingCodexKey(profileId, settings.program === null))
  }
}

/** The names of the settings a change touched, for the audit record. */
const changedKeys = (before: CodexSettings, after: CodexSettings) =>
  (Object.keys(after) as (keyof CodexSettings)[]).filter((key) => before[key] !== after[key])

/**
 * Changes the Codex settings as the user, audited with what changed; turning Codex on installs
 * the pinned version in the background; letting the rules decide answers the calls that wait.
 * The EA and agents are refused: the settings decide whether agents run on another vendor's
 * model and who answers their calls.
 */
export async function updateCodexSettings(input: CodexSettingsInput): Promise<CodexStatus> {
  refuseAgent('change the Codex runtime settings')
  refuseUnprovenDefault('codex', input.default_model)
  const before = await codexSettings.get()
  const given = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
  const after: CodexSettings = { ...before, ...given }
  const changed = changedKeys(before, after)
  if (changed.length > 0) {
    await codexSettings.set(after)
    await audit.record({
      actor: 'user',
      kind: 'system.runtime_changed',
      subject_type: 'system',
      subject_id: 'codex',
      summary: `Changed the Codex runtime settings: ${changed.join(', ')}`,
      detail: { runtime: 'codex', changed, enabled: after.enabled, evaluator_decides: after.evaluator_decides },
    })
    await followSettings(before, after)
    if (!before.evaluator_decides && after.evaluator_decides) {
      await redecideWaitingCodexCalls()
    }
  }
  return codexStatus()
}

/**
 * Tries again after a failure, as the user: installs the pinned version again, or reads the
 * version of the program the user named afresh. The EA and agents are refused, as for a change.
 */
export async function retryCodex(): Promise<CodexStatus> {
  refuseAgent('install the Codex runtime')
  const settings = await codexSettings.get()
  forgetVersions()
  if (settings.enabled && settings.program === null) {
    void installCodex('user')
  }
  return codexStatus()
}
