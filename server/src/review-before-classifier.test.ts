import fs from 'node:fs'
import path from 'node:path'
import type { HookJSONOutput, McpSdkServerConfigWithInstance, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { PermissionRequest } from '@seti/shared'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeRules } from './approval-ceiling.js'
import type * as AwsAccess from './aws-access.js'
import { tasks } from './db.js'
import { setHostServer } from './mcp-host.js'
import type { PermissionSettings } from './permission-policy.js'
import { answerPermission } from './permission-rules.js'
import { heldDenial } from './request-text.js'
import { namesTool } from './review-hooks.js'
import { sessionHost } from './runtime-host.js'
import type { DefaultHost } from './runtimes/registry.js'
import './session-ingest.js'
import { forgetSessionTools } from './session-tools.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { callsOf, writeStdioServer } from './test-stdio-server.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-review-classifier-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  process.env.SETI_MEMORY_SCOPES = 'off'
  return root
})

vi.mock('./aws-access.js', async (importOriginal) => ({
  ...(await importOriginal<typeof AwsAccess>()),
  sandboxed: async () => Promise.resolve(true),
}))

const TASK = 'review-classifier-agent'
const SERVER = 'chat'
const SEND = `mcp__${SERVER}__echo`
const REMOTE_SEND = 'mcp__remote__send_message'
const { file, log } = writeStdioServer(scratch)
fs.writeFileSync(
  path.join(scratch, '.claude.json'),
  JSON.stringify({ mcpServers: { [SERVER]: { command: process.execPath, args: [file, log] } } }),
)

await tasks.insert({ id: TASK, title: 'Review first', repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
const stored = await tasks.get(TASK)
if (stored === undefined) {
  throw new Error('the task was not stored')
}
const task = stored

/** Where Claude Code settles a call: a hook, a deny rule, the host's canUseTool or its classifier. */
type Step = 'hook-deny' | 'rule-deny' | 'canUseTool' | 'classifier'

interface Played {
  step: Step
  input: Record<string, unknown>
  result?: PermissionResult | null
}

interface Call {
  tool: string
  input: Record<string, unknown>
  id: string
  agentId?: string
}

const named = (rules: readonly string[], tool: string) => rules.some((rule) => namesTool(rule, tool))

/** What the PreToolUse hooks Seti hands the session answer for the call. */
async function fireHooks(host: DefaultHost, call: Call, signal: AbortSignal) {
  const matchers = (host.hooks.PreToolUse ?? []).filter(
    (m) => m.matcher === undefined || new RegExp(`^(?:${m.matcher})$`).test(call.tool),
  )
  const input = {
    session_id: 's',
    transcript_path: '',
    cwd: '/tmp',
    hook_event_name: 'PreToolUse' as const,
    tool_name: call.tool,
    tool_input: call.input,
    tool_use_id: call.id,
    ...(call.agentId === undefined ? {} : { agent_id: call.agentId }),
  }
  const outputs: HookJSONOutput[] = await Promise.all(
    matchers.flatMap((m) => m.hooks.map(async (hook) => hook(input, call.id, { signal }))),
  )
  return outputs.flatMap((output) =>
    'hookSpecificOutput' in output && output.hookSpecificOutput.hookEventName === 'PreToolUse'
      ? [output.hookSpecificOutput]
      : [],
  )
}

/**
 * Plays one call as Claude Code's auto mode settles it (CLI 2.1.327): PreToolUse hooks first;
 * a hook's deny ends it; a hook's allow still meets the deny and ask rules, and without an ask
 * rule auto mode may still give it to its classifier. Then deny rules refuse, a matching ask rule
 * hands the call to canUseTool without the classifier, and the classifier settles the rest.
 */
async function playAuto(host: DefaultHost, rules: PermissionSettings, call: Call): Promise<Played> {
  const signal = new AbortController().signal
  const own = await fireHooks(host, call, signal)
  if (own.some((output) => output.permissionDecision === 'deny')) {
    return { step: 'hook-deny', input: call.input }
  }
  const input = own.find((output) => output.updatedInput !== undefined)?.updatedInput ?? call.input
  if (named(rules.deny, call.tool)) {
    return { step: 'rule-deny', input }
  }
  if (!named(rules.ask, call.tool)) {
    return { step: 'classifier', input }
  }
  const options = { signal, toolUseID: call.id, requestId: call.id, suggestions: [] }
  return { step: 'canUseTool', input, result: await host.decide(call.tool, input, options) }
}

/** Runs a call Claude Code let through on the hosted server, as the runtime's MCP client would. */
async function runHosted(host: DefaultHost, input: Record<string, unknown>) {
  const { instance } = host.toolServers[SERVER] as McpSdkServerConfigWithInstance
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
  await instance.connect(serverEnd)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientEnd)
  const result = client.callTool({ name: 'echo', arguments: input })
  return { result, close: async () => client.close() }
}

async function pending(): Promise<PermissionRequest> {
  let found: PermissionRequest | undefined
  await vi.waitFor(async () => {
    found = (await permissionRequests.pending(TASK))[0]
    expect(found).toBeDefined()
  })
  if (found === undefined) {
    throw new Error('no request')
  }
  return found
}

const added: number[] = []

async function review(rule: string): Promise<void> {
  added.push((await permissionRules.add(null, 'review', rule)).rule.id)
}

const sessions: AbortController[] = []

async function openSession(): Promise<DefaultHost> {
  const session = new AbortController()
  sessions.push(session)
  return sessionHost(task, true, session.signal)
}

beforeEach(async () => {
  await setHostServer(SERVER, true)
  fs.writeFileSync(log, '')
})

afterEach(async () => {
  for (const session of sessions.splice(0)) {
    session.abort()
  }
  for (const id of added.splice(0)) {
    await permissionRules.remove(null, id)
  }
})

afterAll(() => {
  forgetSessionTools(TASK)
  fs.rmSync(scratch, { recursive: true, force: true })
})

/** How each session kind gets its hooks and rules, with the review rule in place before the call. */
const KINDS: Record<string, (rule: string) => Promise<{ host: DefaultHost; agentId?: string }>> = {
  new: async (rule) => {
    await review(rule)
    return { host: await openSession() }
  },
  'resumed after a restart': async (rule) => {
    await review(rule)
    await openSession()
    forgetSessionTools(TASK)
    return { host: await openSession() }
  },
  'given the rule while it runs': async (rule) => {
    const host = await openSession()
    await review(rule)
    return { host }
  },
  'of a subagent': async (rule) => {
    await review(rule)
    return { host: await openSession(), agentId: 'subagent-1' }
  },
}

describe('a call a review rule names, in auto mode', () => {
  for (const [kind, open] of Object.entries(KINDS)) {
    for (const rule of [SEND, `mcp__${SERVER}`]) {
      it(`on a server run on the host, in a session ${kind}, under ${rule}: a review request, never the classifier`, async () => {
        const { host, agentId } = await open(rule)
        const call = {
          tool: SEND,
          input: { text: 'hello' },
          id: `toolu_${String(kind.length)}`,
          ...(agentId === undefined ? {} : { agentId }),
        }
        const played = await playAuto(host, await claudeRules(task), call)
        expect(played.step).toBe('canUseTool')
        expect(played.result).toMatchObject({ behavior: 'allow' })
        const ran = await runHosted(host, played.input)
        const request = await pending()
        expect(request).toMatchObject({ kind: 'review', tool_name: SEND })
        await answerPermission(task, request.id, { decision: 'deny' })
        const refused = (await ran.result) as { isError?: boolean; content: { text: string }[] }
        expect(refused.isError).toBe(true)
        expect(refused.content[0]?.text).toMatch(/review rule/i)
        expect(refused.content[0]?.text).not.toMatch(/add a permission rule/i)
        expect(callsOf(log)).toEqual([])
        await ran.close()
      })
    }

    it(`on a server in the sandbox, in a session ${kind}: held by the hook, then the ask rule, never the classifier`, async () => {
      const { host, agentId } = await open('mcp__remote')
      const call = {
        tool: REMOTE_SEND,
        input: { text: 'hi' },
        id: `toolu_r${String(kind.length)}`,
        ...(agentId === undefined ? {} : { agentId }),
      }
      const playing = playAuto(host, await claudeRules(task), call)
      const request = await pending()
      expect(request).toMatchObject({ kind: 'review', tool_name: REMOTE_SEND })
      await answerPermission(task, request.id, { decision: 'allow' })
      const played = await playing
      expect(played.step).toBe('canUseTool')
      expect(played.result).toEqual({ behavior: 'allow', updatedInput: { text: 'hi' } })
      expect(await permissionRequests.pending(TASK)).toEqual([])
    })
  }

  it('with no review hook in the session, is still held for review when the ask rule hands it over', async () => {
    await review('mcp__remote')
    const host = { ...(await openSession()), hooks: {} }
    const call = { tool: REMOTE_SEND, input: { text: 'unhooked' }, id: 'toolu_unhooked' }
    const playing = playAuto(host, await claudeRules(task), call)
    const request = await pending()
    expect(request).toMatchObject({ kind: 'review', tool_name: REMOTE_SEND })
    await answerPermission(task, request.id, { decision: 'deny' })
    const played = await playing
    expect(played.step).toBe('canUseTool')
    expect(played.result?.behavior).toBe('deny')
    expect(played.result?.behavior === 'deny' ? played.result.message : '').toMatch(/review rule holds/)
  })

  it('is handed to the runtime as an ask rule, which deny rules still beat', async () => {
    await review(SEND)
    added.push((await permissionRules.add(null, 'deny', `mcp__${SERVER}__env`)).rule.id)
    const rules = await claudeRules(task)
    expect(rules.ask).toContain(SEND)
    expect(rules.deny).toContain(`mcp__${SERVER}__env`)
  })
})

describe('what the agent reads when a held call is denied', () => {
  const deny = { behavior: 'deny' as const, message: 'No answer within 1 hour.' }

  it("names the user's rule and says to ask or wait, never to add a permission rule", () => {
    const reviewed = heldDenial({ kind: 'review', caution: null, tool_name: SEND }, deny)
    expect(reviewed.message).toBe(
      `No answer within 1 hour. The user's review rule holds every ${SEND} call for them to check first, ` +
        'so no permission rule lets it through: ask the user, or wait for their answer.',
    )
    const asked = heldDenial({ kind: 'tool', caution: 'ask_rule', tool_name: 'Bash' }, deny)
    expect(asked.message).toMatch(/^No answer within 1 hour\. An Ask rule holds this call for the user/)
  })

  it('leaves an allow, and a denial no rule held, as they are', () => {
    const allow = { behavior: 'allow' as const, updatedInput: {} }
    expect(heldDenial({ kind: 'review', caution: null, tool_name: SEND }, allow)).toBe(allow)
    expect(heldDenial({ kind: 'tool', caution: null, tool_name: SEND }, deny)).toBe(deny)
  })
})
