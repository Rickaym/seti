import os from 'node:os'
import { claudeToolCall, clip, type Task } from '@seti/shared'
import { tasks } from './db.js'
import { decideWithin } from './policy/decide-within.js'
import { sourcedRules } from './policy/sources.js'
import { policyCall } from './policy/tool-call.js'
import type { PolicyCall, SourcedRule } from './policy/types.js'
import { ruleSources, workingDirs } from './session-options.js'

/** What the runtime says of an ask: the call's id, and the ask rule that forced it, if it says. */
interface Asked {
  toolUseID: string
  matchedAskRule?: unknown
}

const RULE_CHARS = 80

const shorten = (rule: string) => clip(rule, RULE_CHARS)

/** Seti's reason line for a call an ask rule holds, naming the rule; Seti's own rules say so. */
const askRuleReason = (rule: string, builtIn = false): string =>
  `${builtIn ? "Seti's" : 'Your'} Ask rule holds this: ${shorten(rule)}`

/** The reason line for the rule a decision names by its ref, or null when it names none. */
export function reasonForRef(rules: readonly SourcedRule[], ref: string | null): string | null {
  const rule = ref === null ? undefined : rules.find((one) => one.ref === ref)
  return rule === undefined ? null : askRuleReason(rule.text, rule.ref.startsWith('builtin:'))
}

/** The rule the runtime says forced the ask, in rule syntax, or null when it says none. */
function matchedRule(matched: unknown): string | null {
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

/** The ask rule, not a missing allow rule, that holds the call, or null when none does. */
export async function askRuleOf(
  taskId: string,
  tool: string,
  input: Record<string, unknown>,
  asked: Asked,
): Promise<HeldBy | null> {
  const matched = matchedRule(asked.matchedAskRule)
  if (matched !== null) {
    return { rule: matched, builtIn: false, reason: askRuleReason(matched) }
  }
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return null
  }
  const { rules, decision } = await decidedByRules(task, claudeCall({ tool, input, id: asked.toolUseID }))
  if (decision.step !== 'ask-rule') {
    return null
  }
  const found = rules.find((one) => one.ref === decision.rule)
  const builtIn = found?.ref.startsWith('builtin:') === true
  return { rule: found?.text ?? tool, builtIn, reason: reasonForRef(rules, decision.rule) ?? askRuleReason(tool) }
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
const usersOwnRule = (ref: string) => ref.startsWith('rule:') || ref.startsWith('inherited:user:')

/** Whether a rule is one the user keeps in Seti, global or the agent's own. */
const storedRule = (ref: string) => ref.startsWith('rule:')

const claudeCall = (call: { tool: string; input: Record<string, unknown>; id: string }) =>
  policyCall(claudeToolCall(call.id, call.tool, call.input))

/** How the agent's rules alone decide a call, no classifier; `keeps` picks the allows it reads. */
async function decidedByRules(task: Task, call: PolicyCall, keeps: (ref: string) => boolean = () => true) {
  const all = sourcedRules(await ruleSources(task))
  const rules = all.filter((rule) => rule.behavior !== 'allow' || keeps(rule.ref))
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

/** Whether an allow rule of the user's own (`usersOwnRule`) lets the call, as Seti reads it, run. */
export async function userRuleAllowsCall(task: Task, call: PolicyCall): Promise<boolean> {
  const { decision } = await decidedByRules(task, call, usersOwnRule)
  return decision.verdict === 'allow' && decision.step === 'allow-rule'
}

/**
 * The text of the Allow rule the user keeps in Seti that lets a Claude Code tool call run, as
 * Seti reads it, or null: deny, review and ask rules of every source still win, as for the call.
 */
export async function storedRuleAllowing(
  task: Task,
  call: { tool: string; input: Record<string, unknown>; id: string },
): Promise<string | null> {
  const { rules, decision } = await decidedByRules(task, claudeCall(call), storedRule)
  if (decision.verdict !== 'allow' || decision.step !== 'allow-rule') {
    return null
  }
  return rules.find((one) => one.ref === decision.rule && storedRule(one.ref))?.text ?? null
}

/** Whether an allow rule of the user's own lets a Claude Code tool call run unasked. */
export const userRuleAllows = async (task: Task, tool: string, input: Record<string, unknown>, toolUseId: string) =>
  userRuleAllowsCall(task, claudeCall({ tool, input, id: toolUseId }))
