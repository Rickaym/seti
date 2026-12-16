import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ToolCall } from '@seti/shared'
import { errorText } from './error-text.js'
import type { Launcher } from './launcher.js'
import type { SessionInput } from './runtimes/adapter.js'
import { codexAdapterFor } from './runtimes/codex/adapter.js'
import { ScriptedResponses } from './runtimes/codex/conformance-responses.js'
import { codexCall } from './runtimes/codex/conformance-rig.js'
import { RealProcess, stopAll } from './runtimes/conformance/real-process.js'
import { Channel } from './runtimes/conformance/run.js'
import type { Step } from './runtimes/conformance/script.js'
import type { SessionSpec } from './session-spec.js'

const OUT = path.join(import.meta.dirname, 'runtimes', 'codex', 'reference-turn.json')

/** The ids and folders the recording names, as the projection tests read them. */
const STORED = { thread: '01a20244-c954-7390-bda1-b0194900d368', work: '/work/project', home: '/home/agent' }

const PROMPT = 'Reference turn. SCENARIO:shell-and-edit'

/** The model's turn: a look around, one command, an edit of README.md, and a reply. */
const TURN: Step[] = [
  { think: 'I will look around first.' },
  { call: { tool: 'sh', args: { cmd: 'echo spike-shell-ran > shell-proof.txt; ls' } } },
  { think: 'Now I edit the README.' },
  {
    call: { tool: 'patch', args: { path: 'README.md', diff: '-Old line.\n+New line written by the scripted model.' } },
  },
  { say: 'Done: ran one command and edited README.md.' },
]

const passThrough = { inbound: (line: string) => [line], outbound: (line: string) => ({ lines: [line] }) }

/** A sandboxed launcher in the home that notes each process it starts in `started`. */
const launcherIn = (home: string, started: RealProcess[]): Launcher => ({
  sandboxed: true,
  env: { PATH: '/usr/bin:/bin', HOME: home, CODEX_HOME: path.join(home, '.codex'), OPENAI_API_KEY: 'placeholder' },
  spawn: (request) => {
    const real = new RealProcess(
      {
        command: request.command,
        args: request.args,
        cwd: request.cwd ?? home,
        env: request.env,
        tap: passThrough,
        deaf: false,
      },
      request.signal,
    )
    started.push(real)
    return real
  },
})

/** Every message the pinned Codex sends Seti for one scripted turn, allowing each call, in order. */
async function record(binary: string, root: string): Promise<unknown[]> {
  const home = path.join(root, 'home')
  const work = path.join(root, 'work')
  mkdirSync(path.join(home, '.codex'), { recursive: true })
  mkdirSync(work)
  writeFileSync(path.join(work, 'README.md'), '# demo project\n\nOld line.\n')
  const model = new ScriptedResponses(codexCall)
  const baseUrl = await model.start()
  model.play([TURN])
  const controller = new AbortController()
  const started: RealProcess[] = []
  const decide = async (_call: ToolCall) => Promise.resolve({ allow: true as const })
  const spec = {
    runtime: 'codex',
    cwd: work,
    resume: null,
    toolServers: { shared: [], borrowed: { names: [], digest: '' }, signedIn: [], tokens: [] },
    instructions: { append: '' },
    vendor: { binary, model: null, effort: null, skills: [], servers: [] },
    compaction: { auto: true, window_k: null, threshold_pct: null, instructions: null },
  } as unknown as SessionSpec<'codex'>
  try {
    const adapter = codexAdapterFor(binary, { baseUrl, envKey: 'OPENAI_API_KEY' })
    const host = { decide, elicit: null, hooks: null, toolServers: {} }
    const realised = await adapter.realise(spec, launcherIn(home, started), host, controller)
    const inputs = new Channel<SessionInput>()
    inputs.push({ id: 'reference', content: { text: PROMPT, images: [] } })
    const session = await adapter.open(realised, inputs, null)
    const messages: unknown[] = []
    for await (const report of session.events) {
      if (report.type === 'message' && report.raw !== null) {
        const { message } = report.raw as { message: { method: string } }
        messages.push(message)
        if (message.method === 'turn/completed') {
          break
        }
      }
    }
    const text = JSON.stringify(messages)
      .replaceAll(work, STORED.work)
      .replaceAll(home, STORED.home)
      .replaceAll(threadOf(messages), STORED.thread)
    return JSON.parse(text) as unknown[]
  } finally {
    controller.abort()
    model.close()
    await stopAll(started)
  }
}

/** The thread id Codex gave the recorded session. */
function threadOf(messages: unknown[]): string {
  const [first] = messages as { params?: { thread?: { id?: string } } }[]
  const id = first?.params?.thread?.id
  if (id === undefined) {
    throw new Error('Codex did not start a thread first')
  }
  return id
}

/** Records the reference turn on the Codex program named, into the file the projection tests read. */
async function main(): Promise<void> {
  const binary = process.argv[2]
  if (binary === undefined || binary === '') {
    process.stderr.write('usage: pnpm --silent --filter @seti/server run codex-reference <codex program>\n')
    process.exitCode = 1
    return
  }
  const root = mkdtempSync(path.join(tmpdir(), 'seti-codex-reference-'))
  try {
    writeFileSync(OUT, `${JSON.stringify(await record(path.resolve(binary), root), null, 2)}\n`)
    process.stdout.write(`${OUT}\n`)
  } catch (e) {
    process.stderr.write(`${errorText(e)}\n`)
    process.exitCode = 1
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

await main()
