import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { RpcError, type JsonRpc } from '../json-rpc.js'

/** Codex asks before every command, edit and MCP call; its own sandbox is off inside Seti's. */
export const APPROVAL = 'untrusted'

/** Codex's asks go to Seti, never to a reviewer model; a resumed thread would read its own. */
export const REVIEWER = 'user'

/** A security setting Seti gives Codex on its command line, and the value Codex must read back. */
export type Pinned = readonly [key: string, value: string | boolean]

const FEATURE = 'features.'

const configReply = z.looseObject({ config: z.record(z.string(), z.unknown()) })
const featuresReply = z.looseObject({ data: z.array(z.looseObject({ name: z.string(), enabled: z.boolean() })) })
const threadSettings = z.looseObject({ approvalPolicy: z.unknown(), approvalsReviewer: z.unknown() })

/** The session's error when Codex runs without, or cannot report, a security setting. */
class UnappliedSettings extends Error {
  constructor(detail: string) {
    super(
      `Seti stopped this Codex agent before it ran anything: ${detail}. ` +
        'If Settings, Runtimes, Codex names an own program, clear it so Seti runs the Codex version it installs.',
    )
  }
}

/** The value at a dotted key of Codex's settings, or undefined where nothing is there. */
function at(config: Record<string, unknown>, key: string): unknown {
  let value: unknown = config
  for (const part of key.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) {
      return undefined
    }
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

const shown = (value: unknown) => (value === undefined ? 'nothing' : JSON.stringify(value).slice(0, 60))

/** Refuses the session unless every setting read back as asked; a missing one does not. */
function refuseUnless(read: [key: string, asked: unknown, read: unknown][]): void {
  const wrong = read.filter(([, asked, value]) => !isDeepStrictEqual(asked, value))
  if (wrong.length > 0) {
    const named = wrong.map(([key, asked, value]) => `${key} (asked ${shown(asked)}, read back ${shown(value)})`)
    throw new UnappliedSettings(`Codex did not apply ${named.join(', ')}`)
  }
}

/** Codex's reply to a request that reads its settings, refused when Codex has no such reply. */
async function report<T>(rpc: JsonRpc, method: string, params: unknown, shape: z.ZodType<T>): Promise<T> {
  try {
    const reply = shape.safeParse(await rpc.request(method, params))
    if (reply.success) {
      return reply.data
    }
  } catch (e) {
    if (!(e instanceof RpcError)) {
      throw e
    }
  }
  throw new UnappliedSettings(`Codex did not report its settings through ${method}`)
}

/** Reads back Codex's settings for the folder; refuses any pinned one it did not apply. */
export async function checkConfig(rpc: JsonRpc, cwd: string, pinned: readonly Pinned[]): Promise<void> {
  const { config } = await report(rpc, 'config/read', { cwd }, configReply)
  refuseUnless(pinned.filter(([key]) => !key.startsWith(FEATURE)).map(([key, value]) => [key, value, at(config, key)]))
}

/** Reads back the thread's features; refuses any pinned one Codex did not apply. */
export async function checkFeatures(rpc: JsonRpc, threadId: string, pinned: readonly Pinned[]): Promise<void> {
  const { data } = await report(rpc, 'experimentalFeature/list', { threadId }, featuresReply)
  const enabled = new Map(data.map((feature) => [feature.name, feature.enabled]))
  refuseUnless(
    pinned
      .filter(([key]) => key.startsWith(FEATURE))
      .map(([key, value]) => [key, value, enabled.get(key.slice(FEATURE.length))]),
  )
}

/** Refuses a started or resumed thread whose approval policy or reviewer is not the one Seti sent. */
export function checkThread(reply: unknown): void {
  const settings = threadSettings.safeParse(reply).data
  refuseUnless([
    ['approvalPolicy', APPROVAL, settings?.approvalPolicy],
    ['approvalsReviewer', REVIEWER, settings?.approvalsReviewer],
  ])
}
