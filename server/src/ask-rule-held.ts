import os from 'node:os'
import { askRuleReason, claudeToolCall, clip, type Task } from '@seti/shared'
import { tasks } from './db.js'
import { decideWithin } from './policy/decide-within.js'
import { sourcedRules } from './policy/sources.js'
import { policyCall } from './policy/tool-call.js'
import type { PolicyCall, SourcedRule } from './policy/types.js'
import { ruleSources, workingDirs } from './session-options.js'
import { permissionRules } from './store/permissions.js'

/** What the runtime says of an ask: the call's id, and the ask rule that forced it, if it says. */
interface Asked {
  toolUseID: string
  matchedAskRule?: unknown
}

const RULE_CHARS = 80

const shorten = (rule: string) => clip(rule, RULE_CHARS)

/** Seti's reason line for a call an ask rule holds, naming the rule; Seti's own rules say so. */
const ruleReason = (rule: string, builtIn = false): string => askRuleReason(shorten(rule), builtIn)

/** The reason line for the rule a decision names by its ref, or null when it names none. */
export function reasonForRef(rules: readonly SourcedRule[], ref: string | null): string | null {
  const rule = ref === null ? undefined : rules.find((one) => one.ref === ref)
  return rule === undefined ? null : ruleReason(rule.text, rule.ref.startsWith('builtin:'))
}

/** The rule the runtime says forced the ask, in rule syntax, or null when it says none. */
export function matchedRule(matched: unknown): string | null {
  if (typeof matched !== 'object' || matched === null || !('toolName' in matched)) {
    return null
  }
  const { toolName } = matched
  const content = 'ruleContent' in matched ? matched.ruleContent : undefined
  if (typeof toolName !== 'string') {
    return null
  }
  return typeof content === 'string' && content !== '' ? `${toolName}(${content})` : toolName
}

/** The ask rule that holds a call, in rule syntax, and whether it is one of Seti's own. */
export interface HeldBy {
  rule: string
  builtIn: boolean
  /** Seti's reason line for the request. */
  reason: string
}

/** Whether the rule is an Audit rule, which Claude Code holds as an ask rule and may name for one. */
const isAuditRule = async (taskId: string, text: string) =>
  [...(await permissionRules.list(null)), ...(await permissionRules.list(taskId))].some(
    (rule) => rule.behavior === 'audit' && rule.rule === text,
  )

/** The ask rule, not a missing allow rule, that holds the call, or null when none does. */
export async function askRuleOf(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
  asked: Asked,
): Promise<HeldBy | null> {
  const matched = matchedRule(asked.matchedAskRule)
  const named = matched === null ? null : { rule: matched, builtIn: false, reason: ruleReason(matched) }
  if (matched !== null && !(await isAuditRule(taskId, matched))) {
    return named
  }
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return named
  }
  const { rules, decision } = await decidedByRules(task, claudeCall({ tool, input, id: asked.toolUseID }))
  if (decision.step !== 'ask-rule') {
    return named
  }
  const found = rules.find((one) => one.ref === decision.rule)
  const builtIn = found?.ref.startsWith('builtin:') === true
  return { rule: found?.text ?? tool, builtIn, reason: reasonForRef(rules, decision.rule) ?? ruleReason(tool) }
}

/**
 * Seti's reason line when an ask rule, not a missing allow rule, holds the call, else null.
 * Always would then add an allow rule the ask rule overrides, so the request offers none.
 */
export async function askRuleHolds(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
  asked: Asked,
): Promise<string | null> {
  return (await askRuleOf(taskId, tool, input, asked))?.reason ?? null
}

/**
 * Whether a rule is the user's own: one they keep in Seti or in their own Claude Code settings,
 * never Seti's built-ins or a project's settings file, which whoever writes the repository sets.
 */
const usersOwnRule = (rule: SourcedRule) => rule.ref.startsWith('rule:') || rule.ref.startsWith('inherited:user:')

const STORED = /^rule:(\d+)$/

const claudeCall = (call: { tool: string; input: Record<string, unknown>; id: string }) =>
  policyCall(claudeToolCall(call.id, call.tool, call.input))

/** How the agent's rules alone decide a call, no classifier; `keeps` picks the allows it reads. */
async function decidedByRules(task: Task, call: PolicyCall, keeps: (rule: SourcedRule) => boolean = () => true) {
  const all = sourcedRules(await ruleSources(task))
  const rules = all.filter((rule) => rule.behavior !== 'allow' || keeps(rule))
  const ctx = {
    mode: 'ask' as const,
    rules,
    cwd: task.cwd,
    dirs: [task.cwd, ...workingDirs(task)],
    home: os.homedir(),
    classifier: false,
  }
  return { rules, decision: decideWithin(call, ctx) }
}

/** Whether an allow or audit rule of the user's own (`usersOwnRule`) lets the call run. */
export async function userRuleAllowsCall(task: Task, call: PolicyCall): Promise<boolean> {
  const { decision } = await decidedByRules(task, call, usersOwnRule)
  return (decision.verdict === 'allow' || decision.verdict === 'audit') && decision.step === 'allow-rule'
}

/**
 * The id of the Allow rule the user keeps in Seti, global or the agent's own, that names exactly
 * this Claude Code tool and lets the call run, as Seti reads it, or null. A rule for a whole
 * server never counts, and deny, review and ask rules of every source still win, as for the call.
 */
export async function storedRuleAllowing(
  task: Task,
  call: { tool: string; input: Record<string, unknown>; id: string },
): Promise<number | null> {
  const exact = (rule: SourcedRule) => STORED.test(rule.ref) && rule.text === call.tool
  const { decision } = await decidedByRules(task, claudeCall(call), exact)
  const id =
    decision.verdict === 'allow' && decision.step === 'allow-rule' ? STORED.exec(decision.rule ?? '')?.[1] : null
  return id === null || id === undefined ? null : Number(id)
}

/** Whether an allow rule of the user's own lets a Claude Code tool call run unasked. */
export const userRuleAllows = async (task: Task, tool: string, input: Record<string, unknown>, toolUseId: string) =>
  userRuleAllowsCall(task, claudeCall({ tool, input, id: toolUseId }))
