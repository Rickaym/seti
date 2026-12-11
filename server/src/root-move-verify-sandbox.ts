import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { codexProgram } from './codex-status.js'
import { CLAUDE_HOME } from './config.js'
import { launchPlan } from './launch-plan.js'
import { sandboxFrom } from './launcher.js'
import type { Manifest } from './root-move-manifest.js'
import { rewritten } from './root-move-plan.js'
import { sdkClaude } from './runtimes/claude/bin.js'
import { projectSlug } from './sandbox-mounts.js'
import type { MovedFrom } from './sandbox-moved.js'
import { stopTaskSandbox } from './task-sandbox.js'

/** One check of a moved agent: what it looked at and what it found wrong, if anything. */
export interface VerifyCheck {
  check: string
  problem: string | null
}

/** What a run in the sandbox gave: the script's exit and output, and the turn program's start. */
interface SandboxRan {
  code: number | null
  out: string
  /** The program a turn starts, with why it failed to start in the sandbox, or null when it ran. */
  start: { program: string; problem: string | null } | null
}

/** Runs a script in the agent's sandbox as its next turn would get it; null without a sandbox. */
export type SandboxRun = (task: Task, script: string) => Promise<SandboxRan | null>

const RUN_TIMEOUT_MS = 120_000
const OUTPUT_MAX = 400

export const check = (name: string, problem: string | null): VerifyCheck => ({ check: name, problem })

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

/**
 * Builds the agent's sandbox from the plan its next turn would get, but never its Docker engine,
 * starts the program a turn starts with `--version` through the same mounts, runs the script,
 * and stops the proxy and ssh agent the build started.
 */
export const runInSandbox: SandboxRun = async (task, script) => {
  const plan = await launchPlan(task)
  if (plan.sandbox === null) {
    return null
  }
  const sandbox = await sandboxFrom(task, { ...plan, sandbox: { ...plan.sandbox, docker: null } })
  try {
    if (sandbox === null) {
      return null
    }
    const program = await turnProgram(task)
    let start: SandboxRan['start'] = null
    if (program !== null) {
      const ran = await finished(sandbox.spawn(program, ['--version'], { stdin: 'ignore' }))
      const problem = `exited ${String(ran.code)}: ${ran.err.trim().slice(-OUTPUT_MAX)}`
      start = { program, problem: ran.code === 0 ? null : problem }
    }
    const { code, out } = await finished(sandbox.spawn('sh', ['-c', script], { stdin: 'ignore' }))
    return { code, out, start }
  } finally {
    await stopTaskSandbox(task.id)
  }
}

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`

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

/** The tests run inside the sandbox, by name. */
function sandboxTests(task: Task, manifest: Manifest | null, movedFrom: MovedFrom | null): [string, string][] {
  const work = path.join(task.root ?? '', 'rw', 'work')
  const tests: [string, string][] = [['a no-op runs in the sandbox', 'true'], ...oldPathTests(movedFrom)]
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

/** The checks run inside the agent's own sandbox, each a pass or a fail; none unsandboxed. */
export async function inSandboxChecks(
  task: Task,
  context: { manifest: Manifest | null; movedFrom: MovedFrom | null; run: SandboxRun },
): Promise<VerifyCheck[]> {
  const tests = sandboxTests(task, context.manifest, context.movedFrom)
  const ran = await context.run(task, tests.map(([name, test]) => probe(name, test)).join('\n'))
  if (ran === null) {
    return [check('the sandbox', null)]
  }
  const lines = new Set(ran.out.split('\n'))
  const start = ran.start === null ? [] : [check(`a turn's program ${ran.start.program} starts`, ran.start.problem)]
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
    const before = folder.entries.length - 1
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
