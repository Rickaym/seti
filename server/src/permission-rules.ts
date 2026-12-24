import {
  type AddPermissionRuleInput,
  type AddPermissionRulesInput,
  type AgentPermissions,
  type AnswerPermissionInput,
  type PermissionBehavior,
  type PermissionPolicy,
  type PermissionRequest,
  type PermissionRule,
  type PermissionScope,
  type ReviewCoverage,
  type Task,
  type UndoPermissionRulesInput,
  COMMIT_ID,
  plainThread,
  RUNTIME_NAMES,
} from '@seti/shared'
import { trackPermissionSettled } from './analytics/requests.js'
import { claudeRules } from './approval-ceiling.js'
import { audit } from './audit.js'
import { permissionModeOf } from './bypass-mode.js'
import { noteUserAllowed } from './call-allowed.js'
import { tasks } from './db.js'
import { refuseAgent, refuseDelegates } from './ea-guard.js'
import { noteEdit } from './edit-marks.js'
import { editedRunNote, type EditedValues } from './edit-notes.js'
import { heldFolderSettings } from './folder-settings-trust.js'
import { HttpError } from './http.js'
import { projectSettingsRules, userSettingsRules } from './inherited-rules.js'
import { controlLink } from './node-link.js'
import { changedFields, withFields } from './permission-edits.js'
import { builtInRules, GUARDS } from './permission-policy.js'
import { allowed, denied, inputText, resolveRequest, waitingInput, waitsFor } from './permission-requests.js'
import { answerFields, editAdds } from './permission-text.js'
import { forReader } from './request-reader.js'
import { heldDenial } from './request-text.js'
import { deliverLateDecision, isLateRequest } from './restart-waits.js'
import { reviewCoverage, reviewGaps } from './review-coverage.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { noteUserPart } from './turn-origin.js'

/** Hands every open session the permission rules its task has now, or only the one task's. */
async function refreshPermissions(taskId?: string): Promise<void> {
  const { sessions } = await controlLink.command('sessions.view', {})
  for (const { agent: id } of sessions) {
    const task = taskId === undefined || id === taskId ? await tasks.get(id) : undefined
    if (task !== undefined) {
      const policy = await claudeRules(task)
      await controlLink.command('policy.set', { agent: id, policy }).catch((e: unknown) => {
        process.stderr.write(`permissions: task ${id}: could not update its session: ${String(e)}\n`)
      })
    }
  }
}

/** How many of an agent's past requests its transcript shows. */
const RECENT_REQUESTS = 50

const reviewRules = (rules: readonly PermissionRule[]) =>
  rules.filter((rule) => rule.behavior === 'review').map((rule) => rule.rule)

export async function permissionPolicy(): Promise<PermissionPolicy> {
  const rules = await permissionRules.list(null)
  const review = reviewRules(rules)
  return {
    built_in: builtInRules(),
    inherited: userSettingsRules(),
    guards: GUARDS,
    rules,
    review_gaps: reviewGaps(review, review),
  }
}

/** The agent's rules, with what it loads from its project's Claude Code settings too. */
export async function agentPermissions(task: Task): Promise<AgentPermissions> {
  const policy = await permissionPolicy()
  const own = await permissionRules.list(task.id)
  const review = reviewRules(own)
  return {
    ...policy,
    own,
    project: projectSettingsRules(task.cwd, await heldFolderSettings(task.cwd)),
    review_gaps: reviewGaps(review, [...reviewRules(policy.rules), ...review]),
  }
}

/** The writing tools of a rule's server; `task` null counts only the review rules for every agent. */
export async function ruleCoverage(task: Task | null, rule: string): Promise<ReviewCoverage> {
  const own = task === null ? [] : await permissionRules.list(task.id)
  return reviewCoverage(rule, reviewRules([...(await permissionRules.list(null)), ...own]))
}

async function auditRule(task: Task | null, rule: PermissionRule, change: 'added' | 'removed'): Promise<void> {
  const verb = change === 'added' ? 'Added' : 'Removed'
  const what = `${rule.behavior} rule ${rule.rule}`
  const detail = { behavior: rule.behavior, rule: rule.rule }
  await (task === null
    ? audit.record({
        actor: 'user',
        kind: `system.permission_rule_${change}`,
        subject_type: 'system',
        summary: `${verb} the ${what} for every agent`,
        detail,
      })
    : audit.record({
        actor: 'user',
        kind: `task.permission_rule_${change}`,
        subject_type: 'task',
        subject_id: task.id,
        summary: `${verb} the ${what} for task "${task.title}"`,
        detail: { ...detail, title: task.title },
      }))
}

const RULES_ARE_THE_USERS = 'change permission rules'

/**
 * Adds rules for every agent with `task` null, else for that agent, all or none; a rule in
 * another of allow, ask and deny moves. Each change is audited; open sessions take them now.
 */
export async function addPermissionRules(task: Task | null, input: AddPermissionRulesInput): Promise<PermissionRule[]> {
  refuseAgent(RULES_ARE_THE_USERS)
  const changed = await permissionRules.addMany(task?.id ?? null, input.behavior, [...new Set(input.rules)])
  await recordChanges(task, changed)
  return changed.rules
}

/** Adds rules of several behaviors for every agent, all or none, each audited. */
export async function addRuleSet(rules: readonly { behavior: PermissionBehavior; rule: string }[]) {
  refuseDelegates(RULES_ARE_THE_USERS)
  const changed = await permissionRules.addSet(null, rules)
  await recordChanges(null, changed)
  return changed.rules
}

/** Audits what a change removed and added, then hands open sessions the rules they have now. */
async function recordChanges(
  task: Task | null,
  { added, replaced }: { added: PermissionRule[]; replaced: PermissionRule[] },
) {
  if (added.length + replaced.length === 0) {
    return
  }
  try {
    for (const rule of replaced) {
      await auditRule(task, rule, 'removed')
    }
    for (const rule of added) {
      await auditRule(task, rule, 'added')
    }
  } finally {
    await refreshPermissions(task?.id)
  }
}

/** Takes back a batch, all or none, auditing each rule; returns the rules it put back. */
export async function undoPermissionRules(
  task: Task | null,
  input: UndoPermissionRulesInput,
): Promise<PermissionRule[]> {
  refuseAgent(RULES_ARE_THE_USERS)
  const changed = await permissionRules.revert(task?.id ?? null, input.remove, input.restore)
  await recordChanges(task, changed)
  return changed.rules
}

/** Adds one rule, as addPermissionRules does. */
export async function addPermissionRule(task: Task | null, input: AddPermissionRuleInput): Promise<PermissionRule> {
  const [rule] = await addPermissionRules(task, { behavior: input.behavior, rules: [input.rule] })
  if (rule === undefined) {
    throw new HttpError(500, 'The rule was not added')
  }
  return rule
}

export async function removePermissionRule(task: Task | null, ruleId: number): Promise<void> {
  refuseAgent(RULES_ARE_THE_USERS)
  const rule = await permissionRules.remove(task?.id ?? null, ruleId)
  if (rule === undefined) {
    throw new HttpError(404, 'No such rule')
  }
  await auditRule(task, rule, 'removed')
  await refreshPermissions(task?.id)
}

export const pendingRequests = async (): Promise<PermissionRequest[]> =>
  (await permissionRequests.allPending()).map(forReader)

export const taskRequests = async (taskId: string): Promise<PermissionRequest[]> =>
  (await permissionRequests.recent(taskId, RECENT_REQUESTS)).toReversed().map(forReader)

/** The rules an Always answer keeps: the narrow rule when asked for, else the suggestions. */
const keptRules = (request: PermissionRequest, input: AnswerPermissionInput): string[] =>
  input.narrow === true && request.narrow !== null ? [request.narrow] : request.suggestions

/** Keeps the rules Always allow offered for the request, for the agent or for every agent. */
async function keepRules(task: Task, rules: readonly string[], scope: PermissionScope): Promise<void> {
  for (const rule of rules) {
    await addPermissionRule(scope === 'global' ? null : task, { behavior: 'allow', rule })
  }
}

/** How an answer's audit entry starts, naming the EA question the user said yes to, if any. */
const answeredBy = (allow: boolean, onWord: number | null, requestId: string) =>
  onWord === null
    ? { verb: allow ? 'Allowed' : 'Denied', detail: {} }
    : {
        verb: `On the user's word, the EA ${allow ? 'allowed' : 'denied'}`,
        detail: { on_users_word: onWord, request: requestId },
      }

async function auditAnswer(
  task: Task,
  request: PermissionRequest,
  input: AnswerPermissionInput,
  how: { edited: readonly string[]; lengths: EditedLengths; onWord: number | null },
): Promise<void> {
  const { edited, lengths, onWord } = how
  const allow = input.decision !== 'deny'
  const kept =
    request.kind === 'repeat'
      ? ' and stopped asking about this repeat'
      : ` and always allowed ${keptRules(request, input).join(', ')}`
  const always = input.decision === 'always' ? kept : ''
  const changed = edited.length > 0 ? ` with ${edited.join(', ')} edited` : ''
  const by = answeredBy(allow, onWord, request.id)
  await audit.record({
    actor: 'user',
    kind: allow ? 'task.permission_allowed' : 'task.permission_denied',
    subject_type: 'task',
    subject_id: task.id,
    summary: `${by.verb} ${request.tool_name}${plainThread(request.plain)} for task "${task.title}"${changed}${always}`,
    detail: {
      ...by.detail,
      title: task.title,
      tool: request.tool_name,
      call: request.summary,
      decision: input.decision,
      ...(request.kind === 'repeat' ? { repeat: true } : {}),
      ...(request.kind === 'review' ? { review: true } : {}),
      ...(edited.length > 0 ? { edited: [...edited], edited_lengths: [...lengths] } : {}),
      ...(input.decision === 'always' ? { scope: input.scope ?? 'agent', rules: keptRules(request, input) } : {}),
      ...(input.message === undefined || input.message === '' ? {} : { message: input.message }),
    },
  })
}

/** Each edited field's length before and after the edit, for the audit log; never the text. */
type EditedLengths = readonly string[]

const lengthOf = (value: unknown) => (typeof value === 'string' ? value.length : 0)

/**
 * The input an allowed call runs with, the fields the user's edits change with their new values,
 * their lengths before and after, and the input the request keeps when an edited call runs.
 */
async function callOf(request: PermissionRequest, input: AnswerPermissionInput) {
  const original = waitingInput(request.id)
  const unchanged = { call: original, edited: {}, lengths: [], shown: undefined }
  if (isLateRequest(request.id)) {
    const edits = [input.text, input.subject].some((value) => value !== undefined) || input.keep_breaks === true
    if (Object.keys(input.fields ?? {}).length > 0 || edits) {
      throw new HttpError(409, 'A restart ended this call, so it cannot be edited; allow or deny it as it is')
    }
    return unchanged
  }
  const fields = await answerFields(request, original, input)
  const changed = changedFields(original, fields)
  if (changed.length === 0) {
    return unchanged
  }
  if (!request.editable) {
    throw new HttpError(409, 'This call cannot be edited; allow or deny it as it is')
  }
  const call = withFields(original, fields, editAdds(request))
  const edited: EditedValues = Object.fromEntries(changed.map((key) => [key, fields[key] ?? '']))
  const lengths: EditedLengths = changed.map(
    (key) => `${key}: ${String(lengthOf(original[key]))} to ${String(lengthOf(fields[key]))} characters`,
  )
  return { call, edited, lengths, shown: input.decision === 'deny' ? undefined : inputText(call) }
}

/** The task's request the answer is for; refused unless a call or a restart's leftover waits. */
async function answerable(task: Task, requestId: string, input: AnswerPermissionInput): Promise<PermissionRequest> {
  const request = await permissionRequests.get(requestId)
  if (request?.task_id !== task.id) {
    throw new HttpError(404, 'No such permission request')
  }
  if (request.state !== 'pending' || !(waitsFor(request.id) || isLateRequest(request.id))) {
    throw new HttpError(409, 'The agent no longer waits on this request')
  }
  if (input.decision === 'always' && request.suggestions.length === 0 && request.kind !== 'repeat') {
    throw new HttpError(409, 'This call has no rule to always allow; allow it once instead')
  }
  if (input.narrow === true && (input.decision !== 'always' || request.narrow === null)) {
    throw new HttpError(409, 'This call offers no narrower rule; allow it once or always instead')
  }
  refuseMovedHead(request, input)
  return request
}

/** Refuses an allow for a merge whose card shows another head than the one the user saw. */
function refuseMovedHead(request: PermissionRequest, input: AnswerPermissionInput): void {
  const shown = request.plain?.actions.find((action) => COMMIT_ID.test(action.hint ?? ''))?.hint
  if (input.decision !== 'deny' && input.head !== undefined && input.head !== shown) {
    throw new HttpError(409, 'The pull request moved since you looked: look at its card again')
  }
}

/** Refuses what a Codex or Gemini agent cannot take: Always, which no rule answers, or a note. */
function refuseOffClaude(task: Task, input: AnswerPermissionInput): void {
  if (task.runtime === 'claude') {
    return
  }
  const name = RUNTIME_NAMES[task.runtime]
  if (input.decision === 'always') {
    throw new HttpError(400, `A ${name} agent's request takes Allow or Deny; a rule would not answer for it`)
  }
  if (input.decision === 'deny' && (input.message ?? '') !== '') {
    throw new HttpError(400, `${name} tells its agent only that you refused; it cannot pass on a note`)
  }
}

/**
 * The user's answer to a request the agent waits on; Always allow also keeps its rules, if any.
 * The answer to a request a restart cut off resumes the agent with it instead. `onWord` is the EA
 * question whose spoken or typed yes the EA answers on.
 */
export async function answerPermission(
  task: Task,
  requestId: string,
  input: AnswerPermissionInput,
  onWord: number | null = null,
): Promise<PermissionRequest> {
  refuseAgent('answer permission requests')
  refuseOffClaude(task, input)
  const request = await answerable(task, requestId, input)
  const late = isLateRequest(request.id)
  const deny = input.decision === 'deny'
  const message = deny ? (input.message ?? null) : null
  const { call, edited, lengths, shown } = await callOf(request, input)
  const names = Object.keys(edited)
  const settled = await permissionRequests.settle(request.id, deny ? 'denied' : 'allowed', message, {
    input: shown,
    edited: names,
  })
  if (settled === undefined) {
    throw new HttpError(409, 'The agent no longer waits on this request')
  }
  trackPermissionSettled(settled)
  noteUserPart(task.id)
  if (input.decision === 'always') {
    await keepRules(task, keptRules(settled, input), input.scope ?? 'agent')
  }
  await auditAnswer(task, settled, input, { edited: names, lengths, onWord })
  if (!deny) {
    noteUserAllowed(task.id, settled.call_id)
  }
  const result = deny
    ? heldDenial(settled, denied(message, edited))
    : allowed(settled, call, await permissionModeOf(task), input.decision === 'always')
  await noteEdit(task, settled)
  await resolveRequest(settled, result, deny || names.length === 0 ? undefined : editedRunNote(edited))
  if (late) {
    await deliverLateDecision(settled)
  }
  return settled
}

/** The task the route names, for answers and rules of that agent. */
export async function taskFor(taskId: string): Promise<Task> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    throw new HttpError(404, 'Task not found')
  }
  return task
}
