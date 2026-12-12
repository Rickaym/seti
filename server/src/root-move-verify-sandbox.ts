import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { codexProgram } from './codex-status.js'
import { CLAUDE_HOME } from './config.js'
import { launchPlan, type LaunchPlan } from './launch-plan.js'
import { launcherFrom, sandboxFrom } from './launcher.js'
import { transient, type Manifest } from './root-move-manifest.js'
import { rewritten } from './root-move-plan.js'
import { sdkClaude } from './runtimes/claude/bin.js'
import { projectSlug } from './sandbox-mounts.js'
import type { MovedFrom } from './sandbox-moved.js'
import { stopTaskSandbox } from './task-sandbox.js'

/** One check of a moved agent: what it looked at and what it found wrong, if anything. */
export interface VerifyCheck {
  check: string
  problem: string | null
  /** Why it did not apply, for a thing the move could not break; it passes. */
  note?: string
}

/** What a run as a turn gave: the script's exit and output, and the turn program's start. */
interface SandboxRan {
  code: number | null
  out: string
  /** The program a turn starts, with why it failed to start, or null when it ran. */
  start: { program: string; problem: string | null } | null
  /** It ran on the host, as an agent outside Seti's sandbox runs. */
  host?: true
}

/** Runs a script as the agent's next turn would: in its sandbox, or on the host without one. */
export type SandboxRun = (task: Task, script: string) => Promise<SandboxRan | null>

const RUN_TIMEOUT_MS = 120_000
const OUTPUT_MAX = 400

export const check = (name: string, problem: string | null): VerifyCheck => ({ check: name, problem })

export const skipped = (name: string, note: string): VerifyCheck => ({ check: name, problem: null, note })

/** The program a turn of the agent starts, which its sandbox mounts read-only at its own path. */
async function turnProgram(task: Task): Promise<string | null> {
  switch (task.runtime) {
    case 'claude':
      return sdkClaude()
    case 'codex':
      return codexProgram()
    case 'gemini':
      return process.execPath
  }
}

async function finished(child: ChildProcess): Promise<{ code: number | null; out: string; err: string }> {
  let out = ''
  let err = ''
  child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
  child.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString()))
  const code = await new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('the checks in the sandbox did not end within two minutes'))
    }, RUN_TIMEOUT_MS)
    child.once('error', reject)
    child.once('exit', (exit) => {
      clearTimeout(timer)
      resolve(exit)
    })
  })
  return { code, out, err }
}

/** Starts the program a turn starts with `--version`; why it failed, or null when it ran. */
async function startOf(program: string | null, run: (program: string) => ChildProcess): Promise<SandboxRan['start']> {
  if (program === null) {
    return null
  }
  const ran = await finished(run(program))
  const problem = `exited ${String(ran.code)}: ${ran.err.trim().slice(-OUTPUT_MAX)}`
  return { program, problem: ran.code === 0 ? null : problem }
}

/**
 * Runs the checks as an unsandboxed turn of the agent starts: no bwrap, in its working directory,
 * with the environment its launcher gives (its /tmp in its root, its proxy when that is on) but
 * none of its connections, and in its scope when the host has scopes. The model is never asked.
 */
async function runOnHost(task: Task, plan: LaunchPlan, script: string): Promise<SandboxRan> {
  const launcher = await launcherFrom(task, 'agent', false, plan)
  const signal = AbortSignal.timeout(RUN_TIMEOUT_MS)
  const start = (command: string, args: string[]): ChildProcess => {
    const child =
      launcher.spawn?.({ command, args, cwd: task.cwd, env: launcher.env, signal }) ??
      spawn(command, args, { cwd: task.cwd, env: launcher.env, stdio: ['pipe', 'pipe', 'pipe'], signal })
    child.stdin.end()
    return child
  }
  const begun = await startOf(await turnProgram(task), (program) => start(program, ['--version']))
  const { code, out } = await finished(start('sh', ['-c', script]))
  return { code, out, start: begun, host: true }
}

/**
 * Builds the agent's sandbox from the plan its next turn would get, but never its Docker engine,
 * starts the program a turn starts with `--version` through the same mounts, runs the script,
 * and stops the proxy and ssh agent the build started. An agent outside the sandbox runs both on
 * the host instead, as its turns do.
 */
export const runInSandbox: SandboxRun = async (task, script) => {
  const plan = await launchPlan(task)
  if (plan.sandbox === null) {
    try {
      return await runOnHost(task, plan, script)
    } finally {
      await stopTaskSandbox(task.id)
    }
  }
  const sandbox = await sandboxFrom(task, { ...plan, sandbox: { ...plan.sandbox, docker: null } })
  try {
    if (sandbox === null) {
      return null
    }
    const start = await startOf(await turnProgram(task), (program) =>
      sandbox.spawn(program, ['--version'], { stdin: 'ignore' }),
    )
    const { code, out } = await finished(sandbox.spawn('sh', ['-c', script], { stdin: 'ignore' }))
    return { code, out, start }
  } finally {
    await stopTaskSandbox(task.id)
  }
}

export const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`

/** One line of the script: a named test that prints `<name> ok` or `<name> fail`. */
function probe(name: string, test: string): string {
  const ok = quote(`${name} ok`)
  const fail = quote(`${name} fail`)
  return `if ${test} >/dev/null 2>&1; then echo ${ok}; else echo ${fail}; fi`
}

/** The tests that the old working folder and workspace resolve inside the sandbox. */
function oldPathTests(movedFrom: MovedFrom | null): [string, string][] {
  const tests: [string, string][] = []
  const work = movedFrom?.work ?? null
  const workspace = movedFrom?.workspace ?? null
  if (work !== null) {
    tests.push([`cd to the old working folder ${work}`, `cd ${quote(work)}`])
  }
  if (workspace !== null) {
    tests.push([`the old workspace ${workspace} resolves`, `test -d ${quote(workspace)}`])
  }
  return tests
}

/** The test that a turn starts in the agent's working directory, where its session is filed. */
const cwdTest = (task: Task): [string, string] => [
  `a turn starts in ${task.cwd}`,
  `[ "$(pwd -P)" = "$(cd ${quote(task.cwd)} && pwd -P)" ]`,
]

/** The tests run on the host for an agent outside the sandbox, by name: none runs its code. */
function hostTests(task: Task, movedFrom: MovedFrom | null): [string, string][] {
  const tmp = path.join(task.root ?? '', 'rw', 'tmp')
  return [
    ['a no-op runs as an unsandboxed turn', 'true'],
    cwdTest(task),
    ...oldPathTests(movedFrom),
    [`its /tmp is ${tmp}`, `test "$TMPDIR" = ${quote(tmp)}`],
  ]
}

/** The tests run inside the sandbox, by name. */
function sandboxTests(task: Task, manifest: Manifest | null, movedFrom: MovedFrom | null): [string, string][] {
  const work = path.join(task.root ?? '', 'rw', 'work')
  const tests: [string, string][] = [['a no-op runs in the sandbox', 'true'], cwdTest(task), ...oldPathTests(movedFrom)]
  const worktree = movedFrom?.worktree
  if (worktree !== undefined) {
    tests.push([`git works in the moved worktree ${worktree.dir}`, `git -C ${quote(worktree.dir)} status --porcelain`])
  }
  for (const checkout of manifest?.checkouts ?? []) {
    const venv = path.join(checkout.path, '.venv', 'bin', 'python')
    if (fs.existsSync(rewritten(venv, manifest?.folders ?? []))) {
      tests.push([`the venv ${venv} runs by its old path`, `${quote(venv)} -c pass`])
    }
  }
  const cached = '"$HOME/.cache/.seti-root-check-$$"'
  const linked = quote(path.join(work, '.seti-root-check'))
  const link = `( mkdir -p "$HOME/.cache" && : > ${cached} && ln ${cached} ${linked}; rc=$?; rm -f ${cached} ${linked}; exit $rc )`
  tests.push(['a hard link from the home cache into the working folder', link])
  return tests
}

/**
 * The checks run as the agent's next turn: inside its own sandbox, or on the host for an agent
 * outside it; each a pass or a fail.
 */
export async function inSandboxChecks(
  task: Task,
  context: {
    manifest: Manifest | null
    movedFrom: MovedFrom | null
    run: SandboxRun
    sandboxed: boolean
    /** More tests for the sandbox only, such as the paths the agent's containers bind. */
    extra?: [string, string][]
  },
): Promise<VerifyCheck[]> {
  const tests = context.sandboxed
    ? [...sandboxTests(task, context.manifest, context.movedFrom), ...(context.extra ?? [])]
    : hostTests(task, context.movedFrom)
  const ran = await context.run(task, tests.map(([name, test]) => probe(name, test)).join('\n'))
  if (ran === null) {
    return [check('the sandbox', null)]
  }
  const lines = new Set(ran.out.split('\n'))
  const where = ran.host === true ? ' on the host' : ''
  const start =
    ran.start === null ? [] : [check(`a turn's program ${ran.start.program} starts${where}`, ran.start.problem)]
  return [...start, ...tests.map(([name]) => check(name, lines.has(`${name} ok`) ? null : 'failed in the sandbox'))]
}

/**
 * The transcript the runner resumes: the agent's stored session under the project folder of its
 * working directory, where the session's start looks for it, with its size; a problem when it is
 * missing. A session of another runtime cannot be checked, which fails.
 */
export function sessionCheck(task: Task): VerifyCheck {
  if (task.runtime !== 'claude') {
    return check(`session of the ${task.runtime} runtime`, "Seti cannot check this runtime's session after a move")
  }
  if (task.session_id === null) {
    return check('session: none to resume', null)
  }
  const file = path.join(CLAUDE_HOME, 'projects', projectSlug(task.cwd), `${task.session_id}.jsonl`)
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size
  return size === undefined
    ? check(`session ${file}`, 'the transcript the next turn resumes is missing')
    : check(`session ${file} (${String(size)} bytes)`, null)
}

/** Every project folder of the manifest is at its new slug, with its entries, and none is left. */
export async function projectChecks(manifest: Manifest | null): Promise<VerifyCheck[]> {
  const projects = path.join(CLAUDE_HOME, 'projects')
  const checks: VerifyCheck[] = []
  for (const folder of (manifest?.folders ?? []).filter((each) => each.from.startsWith(`${projects}${path.sep}`))) {
    const before = folder.entries.filter((entry) => entry.path !== folder.from && !transient(entry)).length
    const now = fs.existsSync(folder.to) ? (await fs.promises.readdir(folder.to)).length : 0
    let problem: string | null = null
    if (fs.existsSync(folder.from)) {
      problem = `${folder.from} is still there`
    } else if (now < before) {
      problem = `${folder.to} holds ${String(now)} entries, had ${String(before)}`
    }
    checks.push(
      check(
        `project folder ${path.basename(folder.to)}: ${String(before)} entries before, ${String(now)} now`,
        problem,
      ),
    )
  }
  return checks
}
