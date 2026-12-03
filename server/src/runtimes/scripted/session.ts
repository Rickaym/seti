import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createInterface, type Interface } from 'node:readline'
import type { ToolCall } from '@seti/shared'
import type { Launcher } from '../../launcher.js'
import type { RuntimeSession, SessionInput, SessionReport } from '../adapter.js'
import { controlLine, type ControlLine, type ScriptedCommand, type Verdict } from './dialect.js'
import { scriptedReport } from './project.js'
import { scriptedToolCall } from './tools.js'

/** How Seti decides a call the scripted runtime asks about, until the signal aborts. */
type ScriptedDecide = (call: ToolCall, signal: AbortSignal) => Promise<Verdict>

/** The scripted runtime's own shapes: a neutral decision, JSON lines, and no hooks or modes. */
export interface ScriptedShapes {
  vendor: unknown
  realised: ScriptedRealised
  decide: ScriptedDecide
  elicit: null
  hooks: null
  hostServers: Record<string, never>
  policy: never
  mode: never
}

type Spawn = NonNullable<Launcher['spawn']>

/** What a scripted session starts from: the process to launch and how its asks are answered. */
interface ScriptedRealised {
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
  resume: string | null
  spawn: Spawn
  decide: ScriptedDecide
  signal: AbortSignal
}

const STDERR_TAIL = 2000

/** A command the runtime answers with an ack, before the driver numbers it. */
type Acked = { t: 'interrupt' } | { t: 'retract'; id: string } | { t: 'stop'; job: string }

/** A line as the runtime wrote it: its JSON value, or the text when it is not JSON. */
const parsed = (line: string): unknown => {
  try {
    return JSON.parse(line) as unknown
  } catch {
    return line
  }
}

/** Drives one process of the scripted runtime over its stdio, one JSON object per line. */
class Driver {
  private closing = false
  private over = false
  private rid = 0
  private stderr = ''
  private lines: Interface | null = null
  private readonly acks = new Map<number, { resolve: (taken: boolean) => void; reject: (e: Error) => void }>()
  private readonly asks = new Map<number, AbortController>()
  private readonly exited: Promise<unknown[]>
  private readonly child: ChildProcess
  private readonly decide: ScriptedDecide

  constructor(child: ChildProcess, decide: ScriptedDecide, exited: Promise<unknown[]>) {
    this.child = child
    this.decide = decide
    this.exited = exited
    child.stderr?.on('data', (chunk: Buffer | string) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-STDERR_TAIL)
    })
  }

  write(command: ScriptedCommand): void {
    if (!this.closing && this.child.stdin?.writable === true) {
      this.child.stdin.write(`${JSON.stringify(command)}\n`)
    }
  }

  async *messages(): AsyncGenerator<SessionReport> {
    if (this.child.stdout !== null && !this.closing) {
      this.lines = createInterface({ input: this.child.stdout })
      for await (const line of this.lines) {
        const message = parsed(line)
        const parsedControl = controlLine.safeParse(message)
        const control = parsedControl.success ? parsedControl.data : null
        if (control === null) {
          yield scriptedReport(message)
        } else if (control.t === 'inputState') {
          yield { type: 'input', id: control.id, state: control.state }
        } else {
          this.control(control)
        }
      }
    }
    if (this.closing) {
      return
    }
    const [code, signal] = await this.exited
    this.ended()
    if (code !== 0) {
      throw new Error(`The scripted runtime exited with ${String(code ?? signal)}: ${this.stderr.trim()}`)
    }
  }

  /** Sends a command the runtime answers; resolves with whether it took what was named. */
  async command(command: Acked): Promise<boolean> {
    if (this.over) {
      throw new Error('The scripted runtime has ended')
    }
    this.rid += 1
    const rid = this.rid
    const acked = new Promise<boolean>((resolve, reject) => {
      this.acks.set(rid, { resolve, reject })
    })
    this.write({ ...command, rid })
    return acked
  }

  /** Stops reading at once: a process that ignores the kill must not hold the events open. */
  close(): void {
    this.closing = true
    this.ended()
    this.lines?.close()
    this.child.kill()
  }

  async pump(inputs: AsyncIterable<SessionInput>): Promise<void> {
    for await (const input of inputs) {
      this.write({ t: 'input', id: input.id, text: input.content.text })
    }
  }

  private control(line: Exclude<ControlLine, { t: 'inputState' }>): void {
    if (line.t === 'ack') {
      const waiting = this.acks.get(line.rid)
      this.acks.delete(line.rid)
      if (line.ok) {
        waiting?.resolve(line.taken ?? true)
      } else {
        waiting?.reject(new Error(line.error ?? 'The scripted runtime refused the command'))
      }
      return
    }
    if (line.t === 'withdraw') {
      this.asks.get(line.rid)?.abort()
      this.asks.delete(line.rid)
      return
    }
    const ask = new AbortController()
    this.asks.set(line.rid, ask)
    void this.decide(scriptedToolCall(line.call), ask.signal).then(
      (verdict) => {
        this.asks.delete(line.rid)
        this.write({ t: 'verdict', rid: line.rid, verdict })
      },
      (e: unknown) => {
        this.write({ t: 'verdict', rid: line.rid, verdict: { allow: false, message: String(e) } })
      },
    )
  }

  /** Settles what waits on the process once it ended or Seti closed it. */
  private ended(): void {
    this.over = true
    for (const ask of this.asks.values()) {
      ask.abort()
    }
    this.asks.clear()
    for (const waiting of this.acks.values()) {
      waiting.reject(new Error('The scripted runtime ended before it answered'))
    }
    this.acks.clear()
  }
}

/** Starts a process of the scripted runtime through the launcher and opens or resumes its session. */
export function scriptedSession(
  realised: ScriptedRealised,
  inputs: AsyncIterable<SessionInput>,
): RuntimeSession<ScriptedShapes> {
  const child = realised.spawn({
    command: realised.command,
    args: realised.args,
    cwd: realised.cwd,
    env: realised.env,
    signal: realised.signal,
  })
  const driver = new Driver(child, realised.decide, once(child, 'exit'))
  driver.write({ t: 'open', resume: realised.resume, cwd: realised.cwd })
  void driver.pump(inputs)
  realised.signal.addEventListener('abort', () => {
    driver.close()
  })
  return {
    events: driver.messages(),
    interrupt: async () => {
      await driver.command({ t: 'interrupt' })
    },
    close: () => {
      driver.close()
    },
    retract: async (id) => driver.command({ t: 'retract', id }),
    stopBackground: async (job) => {
      await driver.command({ t: 'stop', job })
    },
  }
}
