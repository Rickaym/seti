import {
  everyCallReason,
  REQUEST_REASONS,
  RUNTIME_NAMES,
  type NodeAnswer,
  type PermissionCaution,
  type PolicyShadowCount,
  type Task,
  type ToolCall,
} from '@seti/shared'
import { regimeOfTask } from './approval-ceiling.js'
import { reasonForRef, userRuleAllowsCall } from './ask-rule-held.js'
import { audit } from './audit.js'
import { auditRuleOf, saveAudited } from './audited-calls.js'
import { tasks } from './db.js'
import type { Ruled } from './egress-grants.js'
import { heldFolderSettings } from './folder-settings-trust.js'
import { outsidePushes, type OutsidePush } from './outward-push.js'
import { guardCommand } from './permission-guard.js'
import { answerByRules, askCodexUser, type UserAnswer } from './permission-requests.js'
import { compareOutcomes } from './policy/compare.js'
import { decideWithin, namedPathsWithin } from './policy/decide-within.js'
import { sourcedRules } from './policy/sources.js'
import { policyCall } from './policy/tool-call.js'
import type { Decision, PolicyCall, PolicyContext } from './policy/types.js'
import { pushReason } from './push-asks.js'
import { QUESTION_TOOL } from './question-tool.js'
import { askQuestions } from './questions.js'
import { resolvePaths } from './resolve-paths.js'
import { countRefHit } from './rule-hits.js'
import { redactSecrets } from './scrub.js'
import { guardScope, ruleSources, workingDirs } from './session-options.js'
import { countShadow } from './shadow-counts.js'

type Verdict = NodeAnswer<'call.decide'>

/**
 * A call's verdict and who let it run: the user's answer, an allow rule of the user's own, or
 * neither (a built-in, the read-only list, the rules deciding a waiting call), which the proxy's
 * grant for its command follows, so only the first two let a merge through unasked there.
 */
export interface RuledVerdict {
  verdict: Verdict
  ruled: Ruled
}

const byNoOne = (verdict: Verdict): RuledVerdict => ({ verdict, ruled: null })

/** Why Seti asks about a call of a server it runs on the host that no rule decides. */
const OUTWARD: PermissionCaution = 'outward'
const ASK_RULE: PermissionCaution = 'ask_rule'

/**
 * The reason and mark of a call: the push check's reason first, then the rules'. An Ask rule's
 * mark wins over the push check's, as the stricter, and its reason follows the push's.
 */
function shownOf(pushes: readonly OutsidePush[], decision: Decision, ruled: string) {
  const askRule = decision.step === 'ask-rule'
  if (pushes.length === 0) {
    return askRule ? { reason: ruled, caution: ASK_RULE } : { reason: ruled }
  }
  const pushed = pushReason(pushes)
  return askRule ? { reason: `${pushed}. ${ruled}`, caution: ASK_RULE } : { reason: pushed, caution: OUTWARD }
}

/** The context Seti's evaluator reads a Codex agent's call in; Codex runs only sandboxed. */
/**
 * The evaluator's context for a Codex call: while the rules decide, a call that no guard or deny,
 * review or ask rule stops runs unasked, as in Bypass; otherwise every such call asks.
 */
async function contextOf(task: Task, rulesDecide: boolean): Promise<PolicyContext> {
  const scope = guardScope(task, true)
  return {
    mode: rulesDecide ? 'bypass' : 'ask',
    rules: sourcedRules(await ruleSources(task, await heldFolderSettings(task.cwd))),
    cwd: task.cwd,
    dirs: [task.cwd, ...workingDirs(task)],
    home: scope.home,
    classifier: false,
    guard: (call) => (call.command === undefined ? null : guardCommand(call.command, scope)),
  }
}

/** The call as the evaluator reads it, with where the paths it names lead. */
async function readCall(call: ToolCall, ctx: PolicyContext): Promise<PolicyCall> {
  const given = policyCall(call)
  const resolved = await resolvePaths(namedPathsWithin(given, ctx), [ctx.cwd, ...ctx.dirs, ctx.home])
  return resolved.size === 0 ? given : { ...given, resolved }
}

/** A call's input as a permission request shows it: the command, the files and diff, or the input. */
function shownInput(call: ToolCall): Record<string, unknown> {
  if (call.shell?.command !== undefined) {
    return { command: call.shell.command }
  }
  const changes = call.edit?.changes ?? []
  if (changes.length > 0) {
    return { file_path: changes.map((change) => change.path).join(', '), diff: changes[0]?.diff ?? '' }
  }
  return typeof call.input === 'object' && call.input !== null ? { ...call.input } : {}
}

/** The folder Codex runs a command in, which it names with each call. */
const cwdOf = (call: ToolCall): string | null => {
  const input = call.input as { cwd?: unknown } | null
  return typeof input?.cwd === 'string' ? input.cwd : null
}

/** The command whose PRs the request shows, run in the folder Codex names, and why Codex runs it. */
const shellOf = (read: PolicyCall, call: ToolCall, task: Task) => ({
  ...(read.command === undefined ? {} : { shell: { command: read.command, cwd: cwdOf(call) ?? task.cwd } }),
  ...(call.shell?.description === undefined ? {} : { description: call.shell.description }),
})

/** Seti's reason line naming the ask rule that holds the call, or null for any other decision. */
function ruleReason(decision: Decision, ctx: PolicyContext): string | null {
  if (decision.step === 'unreadable') {
    return decision.reason
  }
  return decision.step === 'ask-rule' ? (reasonForRef(ctx.rules, decision.rule) ?? decision.reason) : null
}

/** Seti's safety checks ask even where nothing else would: a write to repository state or code. */
const heldBySafety = (decision: Decision): Decision =>
  decision.step === 'safety' && (decision.verdict === 'allow' || decision.verdict === 'audit')
    ? { ...decision, verdict: 'ask' }
    : decision

/** The verdicts that run a call where the rules decide. */
const RUNS: ReadonlySet<Decision['verdict']> = new Set(['allow', 'audit'])

/** Saves a call an Audit rule lets run, before it does; one that cannot be saved asks. */
async function savedFirst(task: Task, { call, read, decision }: Omit<Read, 'slow'>): Promise<Decision> {
  if (decision.verdict !== 'audit') {
    return decision
  }
  const rule = await auditRuleOf(task.id, decision.rule)
  const run = { tool: read.name, callId: call.callId, input: shownInput(call), shell: shellOf(read, call, task).shell }
  const saved = rule === null ? null : await saveAudited(task, { ...run, rule })
  return saved === null ? { ...decision, verdict: 'ask', reason: REQUEST_REASONS.auditUnsaved.text } : decision
}

/** The pushes outside the user's organisations a shell call makes. */
const pushesOf = async (task: Task, call: ToolCall, read: PolicyCall) =>
  read.command === undefined ? [] : outsidePushes(task, read.command, cwdOf(call) ?? task.cwd)

/** Whether an Audit rule names the call and so gives the reason it asks. */
const auditAsks = (decision: Decision, ctx: PolicyContext) =>
  decision.verdict === 'ask' && ctx.rules.some((rule) => rule.ref === decision.rule && rule.behavior === 'audit')

/**
 * Whether a call of a server on the host would run with no one asked, as the relay decides it: a
 * plain allow. A deny, review or ask, the host's own ask when no rule allows it included, is not.
 */
export async function hostCallRunsUnasked(task: Task, call: ToolCall): Promise<boolean> {
  const ctx = await contextOf(task, false)
  return heldBySafety(decideWithin(await readCall(call, ctx), ctx)).verdict === 'allow'
}

/** The reason line of a call that asks: its rule's, its own check's, else why nothing answered it. */
function reasonLine(task: Task, decision: Decision, ctx: PolicyContext, rulesDecide: boolean | null): string {
  const own = decision.verdict === 'review' || decision.step === 'safety' || auditAsks(decision, ctx)
  const unruled = rulesDecide === null ? REQUEST_REASONS.hostAsks.text : userAnswers(task, rulesDecide)
  return ruleReason(decision, ctx) ?? (own ? decision.reason : unruled)
}

/** The reason line of a call that goes to the user because nothing else answers it. */
const userAnswers = (task: Task, rulesDecide: boolean) =>
  rulesDecide ? REQUEST_REASONS.noAllowRule.text : everyCallReason(RUNTIME_NAMES[task.runtime])

/** A Codex call waiting for the user, by request id, which the rules decide once turned on. */
interface WaitingCall {
  taskId: string
  call: ToolCall
}

const waitingCalls = new Map<string, WaitingCall>()

/** Waiting calls the rules answered, which are not counted as the user's answers. */
const answeredByRules = new WeakSet<WaitingCall>()

/** Records what Seti's evaluator would have said beside the user's answer: counts and refs only. */
function recordBeside(call: PolicyCall, decision: Decision, result: UserAnswer, slow: boolean): void {
  if (!result.allow && result.dropped) {
    return
  }
  const answer = result.allow ? 'allow' : 'deny'
  const count: PolicyShadowCount = {
    kind: call.kind,
    tool: call.mcp === undefined ? call.name : 'mcp',
    mode: 'codex',
    sandboxed: true,
    slow,
    verdict: decision.verdict,
    step: decision.step,
    rule: decision.rule ?? '',
    runtime: `user-${answer}`,
    result: compareOutcomes(decision, answer),
  }
  countShadow(count)
}

/** Records a call Seti refused at once by a guard or a deny rule, without its input. */
async function auditRefused(task: Task, call: PolicyCall, decision: Decision): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: 'task.permission_denied',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Refused a call of task "${task.title}": ${redactSecrets(decision.reason)}`,
    detail: { title: task.title, tool: call.name, guard: decision.step === 'guard', rule: decision.rule },
  })
}

/** The user's answers to a Codex agent's questions, by question text, as Codex is answered. */
async function askedUser(task: Task, call: ToolCall, signal: AbortSignal): Promise<Verdict> {
  const questions = (call.question?.questions ?? []).map((one) => ({
    question: one.text,
    header: one.header ?? one.text,
    options: one.options.map((label) => ({ label })),
    multiSelect: one.multiple === true,
  }))
  const options = { signal, toolUseID: call.callId, requestId: call.callId, suggestions: [] }
  const result = await askQuestions(task.id, { questions }, options, signal)
  if (result.behavior !== 'allow') {
    return { allow: false, message: result.message }
  }
  const given = result.updatedInput?.answers
  const entries = typeof given === 'object' && given !== null ? Object.entries(given) : []
  const answers = entries.map(([text, answer]) => [text, Array.isArray(answer) ? answer.join(', ') : String(answer)])
  return { allow: true, input: { answers: Object.fromEntries(answers) } }
}

/**
 * Where a call Seti decides comes from: a runtime's own request about it (`runtime`), a call of
 * Seti's own tools reaching the control plane (`seti`), or one of a server Seti runs on the host
 * (`host`). Seti runs the last two itself, so the user may edit the arguments they run with.
 */
type Origin = 'runtime' | 'seti' | 'host'

/**
 * Seti's answer to a call relayed to an MCP server Seti runs on the host, whatever the agent's
 * runtime: Seti's rules decide it, and the user may edit the arguments the server then gets.
 */
export const decideRelayedCall = async (taskId: string, call: ToolCall, signal: AbortSignal) =>
  (await decideRuledCall(taskId, call, signal, 'host')).verdict

/**
 * Seti's answer to a call of its own tools that reached the control plane with no approval of
 * Seti's, whatever the agent's runtime: decided as the agent's approvals settle any call, and the
 * user may edit the arguments the tool then runs with.
 */
export const decideSetiCall = async (taskId: string, call: ToolCall, signal: AbortSignal) =>
  (await decideRuledCall(taskId, call, signal, 'seti')).verdict

/**
 * The answer to a call that asks the user by itself, or null for any other: a runtime's own
 * question waits for the user, and Seti's ask_question runs at once, since it asks them itself.
 */
async function askedDirectly(task: Task, call: ToolCall, signal: AbortSignal, origin: Origin) {
  if (call.kind === 'question') {
    return askedUser(task, call, signal)
  }
  const seti = origin !== 'host' && call.mcp?.server === 'seti'
  return seti && call.mcp?.tool === QUESTION_TOOL ? ({ allow: true } satisfies Verdict) : null
}

/**
 * Seti's answer to a Codex agent's call. Seti's guards and the user's deny rules refuse it at
 * once; a review or ask rule asks as it does for any agent; an allow, or an audit once the call
 * is saved, runs it unless the user answers each of the agent's calls (Codex's "Rules decide"
 * off); any other call goes to the user, with Allow and Deny only. Beside each answer the user
 * gives, the evaluator's own verdict is counted.
 */
export async function decideRuledCall(
  taskId: string,
  call: ToolCall,
  signal: AbortSignal,
  origin: Origin = 'runtime',
): Promise<RuledVerdict> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return byNoOne({ allow: false, message: 'This agent was deleted.' })
  }
  const direct = await askedDirectly(task, call, signal, origin)
  if (direct !== null) {
    return byNoOne(direct)
  }
  const host = origin === 'host'
  const regime = await regimeOfTask(task)
  const rulesDecide = regime !== 'user'
  // A classifier has not approved a Seti tool call that arrived without a matching approval.
  const ctx = await contextOf(task, !host && (regime === 'rules' || regime === 'bypass'))
  const read = await readCall(call, ctx)
  const started = performance.now()
  const decided = heldBySafety(decideWithin(read, ctx))
  const slow = performance.now() - started > 50
  countRefHit(decided.rule)
  if (decided.verdict === 'deny') {
    await auditRefused(task, read, decided)
    return byNoOne({ allow: false, message: decided.reason })
  }
  const pushes = await pushesOf(task, call, read)
  const mayRun = pushes.length === 0 && (host || rulesDecide)
  const decision = mayRun ? await savedFirst(task, { call, read, decision: decided }) : decided
  if (mayRun && RUNS.has(decision.verdict)) {
    return { verdict: { allow: true }, ruled: (await userRuleAllowsCall(task, read)) ? 'rule' : null }
  }
  const review = decision.verdict === 'review'
  const ruled = reasonLine(task, decision, ctx, host ? null : rulesDecide)
  const shown = { review, rewrites: origin !== 'runtime', ...shownOf(pushes, decision, ruled) }
  return askAbout(task, { call, read, decision, slow }, shown, signal)
}

/** Seti's answer to a Codex agent's call, as `decideRuledCall` gives it, without who let it run. */
export const decideCodexCall = async (taskId: string, call: ToolCall, signal: AbortSignal) =>
  (await decideRuledCall(taskId, call, signal)).verdict

/** The call as Seti read and decided it, and whether deciding it was slow. */
interface Read {
  call: ToolCall
  read: PolicyCall
  decision: Decision
  slow: boolean
}

/** Asks the user about a call the rules leave to them, and counts the evaluator's verdict beside. */
async function askAbout(
  task: Task,
  { call, read, decision, slow }: Read,
  shown: { review: boolean; reason: string; rewrites: boolean; caution?: PermissionCaution },
  signal: AbortSignal,
): Promise<RuledVerdict> {
  const waits: WaitingCall = { taskId: task.id, call }
  const ids: string[] = []
  const opened = (id: string) => {
    ids.push(id)
    waitingCalls.set(id, waits)
  }
  const ask = {
    tool: read.name,
    callId: call.callId,
    input: shownInput(call),
    ...shown,
    opened,
    ...shellOf(read, call, task),
  }
  try {
    const result = await askCodexUser(task.id, ask, [signal])
    const byUser = !answeredByRules.has(waits)
    if (byUser) {
      recordBeside(read, decision, result, slow)
    }
    if (!result.allow) {
      return byNoOne({ allow: false, message: result.message })
    }
    const ruled = byUser ? 'answer' : null
    if (result.input === undefined) {
      return { verdict: { allow: true }, ruled }
    }
    const context = result.context === undefined ? {} : { context: result.context }
    return { verdict: { allow: true, input: result.input, ...context }, ruled }
  } finally {
    for (const id of ids) {
      waitingCalls.delete(id)
    }
  }
}

/** Records a waiting call the rules answered, without its input. */
async function auditByRules(task: Task, call: PolicyCall, decision: Decision): Promise<void> {
  const allow = decision.verdict === 'allow'
  await audit.record({
    actor: 'system',
    kind: allow ? 'task.permission_allowed' : 'task.permission_denied',
    subject_type: 'task',
    subject_id: task.id,
    summary: `${allow ? 'Allowed' : 'Refused'} a waiting call of task "${task.title}" by the rules: ${redactSecrets(decision.reason)}`,
    detail: { title: task.title, tool: call.name, by: 'rules', step: decision.step, rule: decision.rule },
  })
}

/**
 * Decides one waiting call by the rules: an allow or a deny answers it, anything else waits on,
 * one an audit rule names included, since the user has it before them.
 */
async function redecide(id: string, waits: WaitingCall): Promise<void> {
  const task = await tasks.get(waits.taskId)
  if (task === undefined) {
    return
  }
  const ctx = await contextOf(task, false)
  const read = await readCall(waits.call, ctx)
  const decision = decideWithin(read, ctx)
  if (decision.verdict !== 'allow' && decision.verdict !== 'deny') {
    return
  }
  if (decision.verdict === 'allow' && read.command !== undefined) {
    const pushes = await outsidePushes(task, read.command, cwdOf(waits.call) ?? task.cwd)
    if (pushes.length > 0) {
      return
    }
  }
  const answer: UserAnswer =
    decision.verdict === 'allow' ? { allow: true } : { allow: false, message: decision.reason, dropped: false }
  const won = () => {
    answeredByRules.add(waits)
  }
  if ((await answerByRules(id, answer, won)) === undefined) {
    return
  }
  countRefHit(decision.rule)
  await auditByRules(task, read, decision)
}

/**
 * Once the user lets the rules decide for Codex agents, decides every Codex call still waiting
 * for them as a new call would be: allowed or refused by the rules, else it waits on.
 */
export async function redecideWaitingCodexCalls(runtime: Task['runtime'] = 'codex'): Promise<void> {
  for (const [id, waits] of [...waitingCalls]) {
    if ((await tasks.get(waits.taskId))?.runtime === runtime) {
      await redecide(id, waits)
    }
  }
}
