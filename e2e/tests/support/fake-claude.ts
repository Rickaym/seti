import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { answersIn, answersReply, workAfter, type Then } from './fake-answers.js'
import { askingAs } from './fake-ask-rules.js'
import { Asking } from './fake-asking.js'
import { stopChildren } from './fake-children.js'
import { dreamQuery } from './fake-dream.js'
import type { FakeElicit } from './fake-elicit.js'
import { FallbackPlayer } from './fake-fallback.js'
import { Inbox, Outbox, text, type Message, type UserMessage } from './fake-inbox.js'
import { asksForServers, loadedServers, serverStatus, type FakeSettings } from './fake-mcp-servers.js'
import { InProcessClient, type SdkServer } from './fake-mcp.js'
import { actPermission, PERMISSION_PROMPTS, type CanUseTool } from './fake-permission.js'
import { playPlanLimit } from './fake-plan-limit.js'
import { actQuestions, QUESTION_PROMPT } from './fake-question.js'
import type { FakeHooks } from './fake-repeat.js'
import { ASK_REPLY, plainReply, resultFor } from './fake-replies.js'
import { hookTurnOf } from './fake-review.js'
import { sideChatQuery } from './fake-side-chat.js'
import { actSteps, gateOf, type StepActor } from './fake-steps.js'
import { SubagentPlayer } from './fake-subagent.js'
import { saveTranscript } from './fake-transcripts.js'

/** What a prompt asks for to get a background shell from this fake. */
export const SHELL_PROMPT = 'start a background shell'
export const SHELL_COMMAND = 'echo "dev server listening on http://localhost:5173"; while true; do sleep 1; done'
export const SHELL_DESCRIPTION = 'Run the dev server'
/** What a prompt asks for to have the background shells stopped at their time limit. */
export const LIMIT_PROMPT = 'let the shells reach their time limit'
const LIMIT_SUMMARY = `Background command "${SHELL_DESCRIPTION}" was stopped after reaching its background time limit`
/** What a prompt asks for to get the text Seti appended to the system prompt as the reply. */
export const SYSTEM_PROMPT_PROMPT = 'show your system prompt'
/** What a prompt asks for to get the session id, with the one the process resumed, as the reply. */
export const SESSION_PROMPT = 'which session is this'
/** What a prompt asks for to get a turn that runs until it is interrupted or its process ends. */
export const HOLD_PROMPT = 'keep working until stopped'
/** The user row Claude Code writes when Query.interrupt cuts a turn short. */
const INTERRUPT_MARKER = '[Request interrupted by user]'
/**
 * A prompt that calls one tool of the session's seti MCP server, with its arguments as JSON;
 * with `hold` the turn then keeps working until stopped.
 */
export function setiPrompt(tool: string, args: Record<string, unknown> = {}, { hold = false } = {}): string {
  const call = `call seti ${tool} ${JSON.stringify(args)}`
  return hold ? `${HOLD_PROMPT}, then ${call}` : call
}
const SETI_CALL = /call seti ([\w-]+) (\{.*\})\s*$/s
/** A call of another of the session's in-process servers, such as one Seti runs on the host. */
const SERVER_CALL = /call mcp ([\w-]+) ([\w-]+) (\{.*\})\s*$/s

/** The in-process server call a prompt asks for: a seti tool, or a tool of a named server. */
function serverCallOf(prompt: string): { server: string; tool: string; args: string } | null {
  const seti = SETI_CALL.exec(prompt)
  if (seti?.[1] !== undefined && seti[2] !== undefined) {
    return { server: 'seti', tool: seti[1], args: seti[2] }
  }
  const [, server, tool, args] = SERVER_CALL.exec(prompt) ?? []
  return server === undefined || tool === undefined || args === undefined ? null : { server, tool, args }
}
/** The answer of a session whose seti server lacks the tool, as below the level it needs. */
export const NO_SETI_TOOLS = 'This session has no such seti tool.'

/** What a prompt asks for to have its first turn end the process with the given reason. */
export const FAIL_PROMPT = 'fail this turn with'
const FAIL_REASON = /fail this turn with (.+)$/
/** Prompts that failed once; the server keeps this module, so a retry of one succeeds. */
const failedOnce = new Set<string>()

interface SpawnOptions {
  command: string
  args: string[]
  cwd?: string
  env: Record<string, string | undefined>
  signal: AbortSignal
}

interface Options {
  /** Seti's permission callback, which Claude Code calls for each call no rule allows. */
  canUseTool?: CanUseTool
  /** Seti's hooks, which Claude Code calls around each tool call. */
  hooks?: FakeHooks
  /** Seti's answer to an MCP server's question during a call. */
  onElicitation?: FakeElicit
  mcpServers?: Record<string, SdkServer>
  settings?: FakeSettings
  cwd?: string
  resume?: string
  /** A side chat forks the session instead of resuming it. */
  forkSession?: boolean
  /** A dream runs in dontAsk mode with its own tool server. */
  permissionMode?: string
  tools?: string[]
  abortController?: AbortController
  env?: Record<string, string | undefined>
  systemPrompt?: { append?: string }
  /** The model the agent was started on, which the session's start reports as Claude Code does. */
  model?: string
  /** Seti's launcher, which runs the stand-in in the agent's memory scope like the real one. */
  spawnClaudeCodeProcess?: (options: SpawnOptions) => ChildProcess
}

/**
 * The e2e suite's stand-in for Claude Code, which Seti loads through SETI_SDK_MODULE. A prompt
 * that asks for a background shell starts a real process tree under a placeholder Claude Code
 * process, so the Processes view has something real to list and stop.
 */
class FakeClaude {
  /** Like Claude Code, a resumed session keeps its id. */
  private readonly session: string
  private readonly outbox = new Outbox()
  private readonly options: Options
  private claude: ChildProcess | null = null
  private readonly shells = new Map<string, string>()
  private release: (() => void) | null = null
  private readonly asking: Asking
  private inbox: Inbox | null = null
  /** Query.interrupt cut the turn short, so it ends as Claude Code's interrupted turns do. */
  private cut = false
  private seti: InProcessClient | null = null
  private readonly fallback = new FallbackPlayer(this.sdk.bind(this))
  private readonly subagent = new SubagentPlayer(this.sdk.bind(this))

  constructor(options: Options) {
    this.options = options
    this.asking = new Asking(options.canUseTool)
    this.session = options.resume ?? randomUUID()
  }

  private sdk(m: Message): void {
    if (m.type === 'system' && m.subtype === 'init') {
      saveTranscript(this.options.cwd, this.session)
    }
    this.outbox.push({ session_id: this.session, uuid: randomUUID(), ...m })
  }

  private assistant(content: unknown[]): void {
    this.sdk({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude-fake', content },
    })
  }

  private result(said = 'done'): void {
    const cut = this.cut && !this.outbox.ended
    this.cut = false
    if (cut) {
      this.sdk({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: INTERRUPT_MARKER } })
    }
    this.sdk({
      type: 'result',
      subtype: cut ? 'error_during_execution' : 'success',
      is_error: cut,
      result: said,
      errors: [],
      total_cost_usd: 0,
      duration_ms: 1,
      num_turns: 1,
    })
  }

  private background(): void {
    const tasks = [...this.shells].map(([id]) => ({
      task_id: id,
      task_type: 'local_bash',
      description: SHELL_DESCRIPTION,
    }))
    this.sdk({ type: 'system', subtype: 'background_tasks_changed', tasks })
  }

  private outputFile(shellId: string): string {
    const slug = (this.options.cwd ?? 'cwd').replace(/[^\w]/g, '-')
    return path.join(
      os.tmpdir(),
      `claude-${String(os.userInfo().uid)}`,
      slug,
      this.session,
      'tasks',
      `${shellId}.output`,
    )
  }

  private startShell(): void {
    const shellId = `b${randomUUID().replace(/-/g, '').slice(0, 8)}`
    const toolUseId = `toolu_${shellId}`
    const file = this.outputFile(shellId)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    this.assistant([
      {
        type: 'tool_use',
        id: toolUseId,
        name: 'Bash',
        input: { command: SHELL_COMMAND, description: SHELL_DESCRIPTION, run_in_background: true },
      },
    ])
    const env = { ...process.env, ...this.options.env }
    const args = ['-c', 'bash -c "$0" > "$1" 2>&1 & exec sleep 3600', SHELL_COMMAND, file]
    this.claude?.kill('SIGKILL')
    const launch = this.options.spawnClaudeCodeProcess
    this.claude =
      launch === undefined
        ? spawn('/bin/bash', args, { env, stdio: 'ignore' })
        : launch({ command: '/bin/bash', args, env, signal: new AbortController().signal })
    this.shells.set(shellId, file)
    this.background()
    this.sdk({
      type: 'system',
      subtype: 'task_started',
      task_id: shellId,
      tool_use_id: toolUseId,
      description: SHELL_DESCRIPTION,
      is_backgrounded: true,
      task_type: 'local_bash',
    })
    this.sdk({
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: toolUseId,
            content: `Command running in background with ID: ${shellId}. Output is being written to: ${file}. You will be notified when it completes.`,
          },
        ],
      },
      tool_use_result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: shellId },
    })
    this.assistant([{ type: 'text', text: 'The dev server runs in the background.' }])
  }

  /** Reports the session's start, as Claude Code does, and names the session it resumed. */
  private whichSession(): void {
    this.sdk({
      type: 'system',
      subtype: 'init',
      model: this.options.model ?? 'claude-fake',
      permissionMode: 'auto',
      cwd: this.options.cwd ?? '',
      tools: [],
      plugins: [],
      mcp_servers: [],
    })
    this.assistant([{ type: 'text', text: `Session ${this.session}, resumed ${this.options.resume ?? 'none'}` }])
  }

  private async hold(): Promise<void> {
    this.assistant([{ type: 'text', text: 'Working on it.' }])
    await new Promise<void>((resolve) => {
      this.release = resolve
    })
  }

  interrupt(): void {
    this.cut = this.asking.takeBack() || this.release !== null
    this.release?.()
    this.release = null
  }

  private toolResult(toolUseId: string, content: string, output?: unknown): void {
    this.sdk({
      type: 'user',
      parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content }] },
      ...(output === undefined ? {} : { tool_use_result: output }),
    })
  }

  /** What a scripted turn uses to speak, return tool results and see the session end. */
  private actor(): StepActor {
    return {
      assistant: (content) => {
        this.assistant(content)
      },
      toolResult: (id, content, output) => {
        this.toolResult(id, content, output)
      },
      ended: () => this.outbox.ended,
      joined: () => this.takeJoining(),
    }
  }

  /** Takes the updates queued to join this turn, as Claude Code does between tool calls. */
  private takeJoining(): string[] {
    return (this.inbox?.joining() ?? []).map((m) => {
      if (m.uuid !== undefined) {
        this.sdk({ type: 'command_lifecycle', command_uuid: m.uuid, state: 'started' })
      }
      return text(m)
    })
  }

  /** Calls a tool of an in-process server as Claude Code would, shows the call and its answer. */
  private async callServer(server: string, tool: string, args: string, then: Then): Promise<void> {
    const instance = this.options.mcpServers?.[server]?.instance
    if (instance === undefined) {
      this.assistant([{ type: 'text', text: NO_SETI_TOOLS }])
      return
    }
    const client = server === 'seti' ? (this.seti ?? new InProcessClient(instance)) : new InProcessClient(instance)
    if (server === 'seti') {
      this.seti = client
    }
    if (!(await client.tools()).includes(tool)) {
      this.assistant([{ type: 'text', text: NO_SETI_TOOLS }])
      return
    }
    const id = `toolu_${server}_${randomUUID().slice(0, 8)}`
    const input = JSON.parse(args) as unknown
    this.assistant([{ type: 'tool_use', id, name: `mcp__${server}__${tool}`, input }])
    this.toolResult(id, await client.call(tool, input, id))
    this.assistant([{ type: 'text', text: `Called ${server} ${tool}.` }])
    await then?.()
  }

  /** The shells' processes are the placeholder's children; ending them ends the shell. */
  private killShells(): void {
    stopChildren(this.claude?.pid)
  }

  /** Acts out a turn; false when it failed and ended the stream, unless an interrupt cut it. */
  private async played(prompt: string): Promise<boolean> {
    try {
      await (PERMISSION_PROMPTS.some((ask) => prompt.includes(ask))
        ? actPermission(askingAs({ ...this.options, canUseTool: this.asking.ask }), this.actor(), prompt)
        : (this.fallback.play(prompt, this.actor()) ?? this.subagent.play(prompt) ?? this.answer(prompt)))
      return true
    } catch (e) {
      if (!this.cut && !this.outbox.ended) {
        this.outbox.fail(e instanceof Error ? e : new Error(String(e)))
      }
      return this.cut
    }
  }

  async run(input: AsyncIterable<UserMessage>): Promise<void> {
    const inbox = Inbox.reading(input)
    this.inbox = inbox
    for (let m = await inbox.next(); m !== null && !this.outbox.ended; m = await inbox.next()) {
      if (m.uuid !== undefined) {
        this.sdk({ type: 'command_lifecycle', command_uuid: m.uuid, state: 'started' })
      }
      if (playPlanLimit(text(m), this.sdk.bind(this))) {
        continue
      }
      const reason = FAIL_REASON.exec(text(m))?.[1]
      if (reason !== undefined && !failedOnce.has(text(m))) {
        failedOnce.add(text(m))
        this.assistant([{ type: 'text', text: 'Starting.' }])
        this.outbox.fail(new Error(`Claude Code process exited with code 1: ${reason}`))
        return
      }
      if (!(await this.played(text(m)))) {
        return
      }
      this.result(resultFor(text(m)))
    }
    this.close()
  }

  /** Acts out the turn a prompt asks for, short of its result. */
  private async answer(prompt: string): Promise<void> {
    const call = serverCallOf(prompt)
    const gate = gateOf(prompt)
    const hooked = hookTurnOf(prompt)
    const answers = answersIn(prompt)
    if (answers !== null) {
      this.assistant([{ type: 'text', text: answersReply(answers) }])
    } else if (call !== null) {
      const then = prompt.includes(HOLD_PROMPT) ? async () => this.hold() : workAfter(prompt, this.actor())
      await this.callServer(call.server, call.tool, call.args, then)
    } else if (prompt.includes(QUESTION_PROMPT)) {
      await actQuestions(prompt, this.asking.ask, this.actor())
    } else if (hooked !== undefined) {
      await hooked(this.options.hooks, this.actor(), this.options.onElicitation)
    } else if (prompt.includes(SHELL_PROMPT)) {
      this.startShell()
    } else if (prompt.includes(LIMIT_PROMPT)) {
      for (const shellId of [...this.shells.keys()]) {
        this.stopTask(shellId, LIMIT_SUMMARY)
      }
    } else if (gate !== undefined) {
      await actSteps(prompt, gate, this.actor(), ASK_REPLY)
    } else if (prompt.includes(HOLD_PROMPT)) {
      await this.hold()
    } else if (prompt.includes(SESSION_PROMPT)) {
      this.whichSession()
    } else {
      this.assistant([{ type: 'text', text: this.spoken(prompt) }])
    }
  }

  /** What a turn that only speaks says: its MCP servers, its system prompt or a plain reply. */
  private spoken(prompt: string): string {
    if (asksForServers(prompt)) {
      return loadedServers(this.options.settings)
    }
    return prompt.includes(SYSTEM_PROMPT_PROMPT) ? (this.options.systemPrompt?.append ?? '') : plainReply(prompt)
  }

  stopTask(shellId: string, summary = SHELL_DESCRIPTION): void {
    const file = this.shells.get(shellId)
    if (file === undefined) {
      return
    }
    this.killShells()
    this.shells.delete(shellId)
    this.sdk({
      type: 'system',
      subtype: 'task_updated',
      task_id: shellId,
      patch: { status: 'killed', end_time: Date.now() },
    })
    this.sdk({
      type: 'system',
      subtype: 'task_notification',
      task_id: shellId,
      tool_use_id: `toolu_${shellId}`,
      status: 'stopped',
      output_file: file,
      summary,
    })
    this.background()
  }

  close(): void {
    this.interrupt()
    this.killShells()
    this.claude?.kill('SIGKILL')
    this.claude = null
    this.outbox.end()
  }

  messages(): AsyncGenerator<Message> {
    return this.outbox.drain()
  }
}

/** The Agent SDK's streaming `query`, as far as Seti's runner and side chats use it. */
export function query({ prompt, options = {} }: { prompt: AsyncIterable<UserMessage>; options?: Options }) {
  if (options.forkSession === true) {
    return sideChatQuery(prompt, options)
  }
  if (options.permissionMode === 'dontAsk' && options.mcpServers?.dream !== undefined) {
    return dreamQuery(prompt, options)
  }
  const fake = new FakeClaude(options)
  void fake.run(prompt)
  return Object.assign(fake.messages(), {
    interrupt: async () => {
      fake.interrupt()
      return Promise.resolve()
    },
    stopTask: async (taskId: string) => {
      fake.stopTask(taskId)
      return Promise.resolve()
    },
    close: () => {
      fake.close()
    },
    mcpServerStatus: async () => Promise.resolve(serverStatus(options.settings)),
  })
}
