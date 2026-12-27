import os from 'node:os'
import { claudeToolCall, REQUEST_REASONS, type Task } from '@seti/shared'
import { regimeOfTask } from './approval-ceiling.js'
import { matchedRule } from './ask-rule-held.js'
import { auditRuleOf, saveAudited, type AuditedBy } from './audited-calls.js'
import { permissionModeOf } from './bypass-mode.js'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { heldFolderSettings } from './folder-settings-trust.js'
import { policyMode } from './policy/claude-call.js'
import { decideWithin, namedPathsWithin } from './policy/decide-within.js'
import { sourcedRules } from './policy/sources.js'
import { policyCall } from './policy/tool-call.js'
import type { Decision, PolicyContext, SourcedRule } from './policy/types.js'
import type { PrSource } from './request-prs.js'
import { resolvePaths } from './resolve-paths.js'
import { folderSettingsOf } from './runtimes/claude/folder-settings.js'
import { redactSecrets } from './scrub.js'
import { ruleSources, workingDirs } from './session-options.js'
import { permissionRules } from './store/permissions.js'

/** A call Claude Code hands to Seti, with what it says of why. */
export interface HandedCall {
  tool: string
  input: Record<string, unknown>
  id: string
  /** The shell command it runs and where. */
  shell?: PrSource | undefined
  /** Whether the agent plans, as the runtime's hook reported it; undefined when it did not. */
  plans: boolean | undefined
  blockedPath?: string | undefined
  matchedAskRule?: unknown
  decisionReason?: string | undefined
}

/** The rules a Claude agent runs with, held folder settings read as its session reads them. */
async function rulesOf(task: Task): Promise<SourcedRule[]> {
  const own = sourcedRules(await ruleSources(task, await heldFolderSettings(task.cwd)))
  const { ask, deny } = (await folderSettingsOf(task.cwd)).rules
  const folder = (behavior: 'ask' | 'deny', texts: readonly string[]) =>
    texts.map((text, i) => ({ behavior, text, ref: `folder:${behavior}:${String(i)}`, anchor: task.cwd }))
  return [...own, ...folder('ask', ask), ...folder('deny', deny)]
}

/** Seti's own decision on the call, with no classifier, since Claude Code already handed it on. */
async function decisionOn(task: Task, handed: HandedCall): Promise<Decision> {
  const ctx: PolicyContext = {
    mode: handed.plans === true ? 'plan' : policyMode(await permissionModeOf(task)),
    rules: await rulesOf(task),
    cwd: task.cwd,
    dirs: [task.cwd, ...workingDirs(task)],
    home: os.homedir(),
    classifier: false,
  }
  const call = policyCall(claudeToolCall(handed.id, handed.tool, handed.input))
  const resolved = await resolvePaths(namedPathsWithin(call, ctx), [ctx.cwd, ...ctx.dirs, ctx.home])
  return decideWithin(resolved.size === 0 ? call : { ...call, resolved }, ctx)
}

/** An Audit rule's word on a call: it is saved and runs, or it asks for the reason given. */
export type AuditWord = { runs: true } | { runs: false; reason: string }

const asks = (reason: string): AuditWord => ({ runs: false, reason })

const HOLDS = new Set(['deny', 'review'])

/** Whether Claude Code gives a reason of its own and no rule, as for a safety check. */
function ownReason({ decisionReason, input }: HandedCall): boolean {
  const given = decisionReason?.trim() ?? ''
  return given !== '' && given !== input.description
}

/** Whether a rule other than an Audit rule, or Claude Code's own reason, is why it asks. */
function askedElsewhere(handed: HandedCall, audits: readonly string[], decision: Decision): boolean {
  const matched = matchedRule(handed.matchedAskRule)
  const named = matched === null ? !ownReason(handed) : audits.includes(matched)
  return decision.step === 'ask-rule' || HOLDS.has(decision.verdict) || !named
}

/** The reason a call asks for, with any path outside the agent's folders it names. */
const withPath = (word: AuditWord, blockedPath: string | undefined): AuditWord =>
  word.runs || blockedPath === undefined ? word : asks(`${word.reason}. Path: ${redactSecrets(blockedPath)}`)

async function wordOn(task: Task, handed: HandedCall, rule: AuditedBy | null, decision: Decision): Promise<AuditWord> {
  if (rule === null || handed.blockedPath !== undefined) {
    return asks(REQUEST_REASONS.auditMore.text)
  }
  if ((await regimeOfTask(task)) === 'user') {
    return asks(REQUEST_REASONS.auditAnswers.text)
  }
  if (decision.verdict !== 'audit') {
    return asks(decision.reason)
  }
  if (handed.plans === undefined) {
    return asks(REQUEST_REASONS.auditPlans.text)
  }
  const { tool, input, id, shell } = handed
  const saved = await saveAudited(task, { tool, callId: id, input, rule, shell })
  return saved === null ? asks(REQUEST_REASONS.auditUnsaved.text) : { runs: true }
}

async function wordFor(taskId: string, handed: HandedCall): Promise<AuditWord | null> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return null
  }
  const stored = [...(await permissionRules.list(null)), ...(await permissionRules.list(taskId))]
  const audits = stored.filter((rule) => rule.behavior === 'audit').map((rule) => rule.rule)
  if (audits.length === 0) {
    return null
  }
  const decision = await decisionOn(task, handed)
  const matched = matchedRule(handed.matchedAskRule)
  if (askedElsewhere(handed, audits, decision)) {
    return null
  }
  const rule = await auditRuleOf(taskId, decision.rule)
  return rule === null && matched === null
    ? null
    : withPath(await wordOn(task, handed, rule, decision), handed.blockedPath)
}

/**
 * What the user's Audit rules say of a call Claude Code handed to Seti, which it does for every
 * call one names; null when none names it, an Ask, Review or Deny rule holds it anyway, or the
 * rules could not be read, so the call asks as any other.
 */
export async function auditedCall(taskId: string, handed: HandedCall): Promise<AuditWord | null> {
  try {
    return await wordFor(taskId, handed)
  } catch (e) {
    process.stderr.write(`permissions: could not read the audit rules for ${taskId}: ${errorText(e)}\n`)
    return null
  }
}
