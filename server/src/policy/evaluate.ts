import { REQUEST_REASONS as REASONS } from '@seti/shared'
import { TOO_LONG, tooLong } from './command-size.js'
import { HELD_MERGE, mergeBeyondHold } from './held-merge.js'
import { anyPlace, everyPlace, insideAny, resolvePath } from './paths.js'
import { readOnly } from './read-only.js'
import { matchesCall, prepare, type Prepared } from './rule-match.js'
import { droppedInAuto } from './rule-parse.js'
import { criticalRemoval, isProtected } from './safety.js'
import { commandShape, denyRead } from './shell-forms.js'
import { shellAllow, shellMatch } from './shell-rules.js'
import { splitShell } from './shell-split.js'
import type {
  Decision,
  DecisionStep,
  PolicyCall,
  PolicyContext,
  PolicyMode,
  Resolved,
  RuleBehavior,
  Verdict,
} from './types.js'

const decision = (verdict: Verdict, step: DecisionStep, reason: string, rule: Prepared | null = null): Decision => ({
  verdict,
  step,
  rule: rule?.rule.ref ?? null,
  reason,
})

const ofBehavior = (rules: readonly Prepared[], behavior: RuleBehavior) =>
  rules.filter((prepared) => prepared.rule.behavior === behavior)

/** The first deny or ask rule that matches the call, its command included. */
function firstMatch(rules: readonly Prepared[], call: PolicyCall, ctx: PolicyContext): Prepared | undefined {
  const direct = rules.find((prepared) => matchesCall(prepared, call, ctx))
  return direct ?? (call.command === undefined ? undefined : shellMatch(call.command, rules, ctx, call.resolved))
}

/** Whether the built-in merge rule meets a merge the write hold cannot show in full. */
const beyondHold = (prepared: Prepared, call: PolicyCall) =>
  prepared.rule.ref === `builtin:allow:${HELD_MERGE}` &&
  call.command !== undefined &&
  mergeBeyondHold(call.command) !== null

/** Seti's review rules name a tool-server tool or a whole server, bare or as `server__*`. */
const reviews = (text: string, tool: string) => {
  const server = text.endsWith('__*') ? text.slice(0, -3) : text
  return text === tool || tool.startsWith(`${server}__`)
}

/**
 * Why no allow rule may approve the call, whatever it says, or null: `linked` is a write that
 * reaches a protected path only through a symlink.
 */
function unsafe(call: PolicyCall, ctx: PolicyContext): 'critical' | 'protected' | 'linked' | null {
  if (call.command !== undefined) {
    const where = { cwd: ctx.cwd, home: ctx.home, dirs: ctx.dirs }
    const shapes = splitShell(call.command).all.map(commandShape)
    return shapes.some((shape) => criticalRemoval(shape.words, where)) ? 'critical' : null
  }
  const writes = call.kind === 'edit' ? call.writes.map((given) => resolvePath(given, ctx.cwd, ctx.home)) : []
  if (writes.some(isProtected)) {
    return 'protected'
  }
  return writes.some((one) => anyPlace(one, call.resolved, isProtected)) ? 'linked' : null
}

/**
 * Why Seti cannot read a shell line in full, or null when it can: scripts nested deeper than it
 * reads, or a command past the cap on leading assignments and wrappers.
 */
function unreadable(command: string): string | null {
  const split = splitShell(command)
  if (split.deep) {
    return 'Scripts nest too deep to read'
  }
  return split.all.some((part) => !denyRead(part).complete) ? 'Too many assignments or wrappers to read' : null
}

/** Modes that hand undecided calls to the classifier, which drop the broad allow rules first. */
const classified = (mode: PolicyMode) => mode === 'auto' || mode === 'plan'

/** The sandbox's built-in `Bash` allow, kept in auto without a classifier for fully read lines. */
const sandboxShell = ({ rule, target }: Prepared) =>
  rule.ref.startsWith('builtin:') && target.type === 'tool' && target.name === 'Bash'

/** A shell call Seti reads in full that keeps no terminal open for later input. */
const fullyRead = (call: PolicyCall) =>
  call.command !== undefined && call.interactive !== true && splitShell(call.command).plain

/** The allow rules the mode keeps: a mode with a classifier behind it drops the broad ones. */
function usableAllows(call: PolicyCall, rules: readonly Prepared[], ctx: PolicyContext): readonly Prepared[] {
  if (!classified(ctx.mode)) {
    return rules
  }
  const read = ctx.mode === 'auto' && !ctx.classifier && fullyRead(call)
  return rules.filter((prepared) => !droppedInAuto(prepared.target) || (read && sandboxShell(prepared)))
}

function allowRule(call: PolicyCall, rules: readonly Prepared[], ctx: PolicyContext): Prepared | undefined {
  const usable = usableAllows(call, rules, ctx)
  if (call.command !== undefined) {
    return shellAllow(
      { command: call.command, interactive: call.interactive === true, resolved: call.resolved },
      usable,
      ctx,
    )
  }
  return usable.find((prepared) => matchesCall(prepared, call, ctx))
}

/** Tools that only track the agent's own work, which no mode asks about. */
const UNASKED = new Set([
  'TodoWrite',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskUpdate',
  'TaskOutput',
  'BashOutput',
  'EnterPlanMode',
])

/** Whether every path is inside the working directories, as given and where it leads. */
const inside = (paths: readonly string[], resolved: Resolved | undefined, ctx: PolicyContext) =>
  paths.length > 0 &&
  paths.every((given) => everyPlace(resolvePath(given, ctx.cwd, ctx.home), resolved, (p) => insideAny(p, ctx.dirs)))

/** Auto mode allows edits inside the working directories and asks for one a symlink leads out. */
function autoEdit(call: PolicyCall, ctx: PolicyContext): Decision {
  if (inside(call.writes, call.resolved, ctx)) {
    return decision('allow', 'mode', 'Auto mode allows edits inside the working directories')
  }
  if (inside(call.writes, undefined, ctx)) {
    return decision('ask', 'mode', REASONS.symlinkEdit.text)
  }
  return ctx.classifier
    ? decision('defer', 'mode', "No rule decides it, so the runtime's classifier does")
    : decision('ask', 'mode', REASONS.noRule.text)
}

/** What the mode does with a call no rule decided. */
function byMode(call: PolicyCall, ctx: PolicyContext): Decision {
  if (ctx.mode === 'bypass' || UNASKED.has(call.name)) {
    return decision('allow', 'mode', ctx.mode === 'bypass' ? 'Bypass allows it' : "It only tracks the agent's own work")
  }
  const reads = call.kind === 'read' || call.kind === 'search'
  if (reads && (ctx.mode === 'auto' || inside(call.reads, call.resolved, ctx))) {
    return decision('allow', 'mode', 'It reads, inside the working directories or in auto mode')
  }
  if (ctx.mode === 'auto' && call.kind === 'edit') {
    return autoEdit(call, ctx)
  }
  if (ctx.classifier && (ctx.mode === 'auto' || (ctx.mode === 'plan' && call.kind !== 'edit'))) {
    return decision('defer', 'mode', "No rule decides it, so the runtime's classifier does")
  }
  return decision('ask', 'mode', REASONS.noRule.text)
}

/** A protected write runs in bypass, goes to the classifier in auto, and asks otherwise. */
const PROTECTED: Record<PolicyMode, Verdict> = { bypass: 'allow', auto: 'defer', ask: 'ask', plan: 'ask' }

const protectedWrite = (ctx: PolicyContext): Verdict =>
  PROTECTED[ctx.mode] === 'defer' && !ctx.classifier ? 'ask' : PROTECTED[ctx.mode]

/** Without a classifier, Seti's own read-only list lets a line it fully reads run in every mode. */
const readsOnly = (call: PolicyCall, ctx: PolicyContext) =>
  !ctx.classifier &&
  ctx.mode !== 'bypass' &&
  call.command !== undefined &&
  call.interactive !== true &&
  readOnly(call.command, ctx, call.resolved)

/** An audit rule read as an allow rule, so it lets nothing through that one would not. */
const asAllow = (prepared: Prepared): Prepared => ({ ...prepared, rule: { ...prepared.rule, behavior: 'allow' } })

/** What becomes of a call an audit rule names: saved where it would run, asked where unsure. */
function audited(rule: Prepared, base: Decision): Decision {
  if (base.verdict === 'allow') {
    return { ...base, verdict: 'audit', rule: rule.rule.ref }
  }
  if (base.verdict === 'defer') {
    const reason = base.step === 'mode' ? REASONS.auditMore.text : base.reason
    return { ...base, verdict: 'ask', reason, rule: rule.rule.ref }
  }
  return base.reason === REASONS.noRule.text ? { ...base, reason: REASONS.auditMore.text, rule: rule.rule.ref } : base
}

/**
 * Decides a call no deny, review or ask rule holds. An audit rule names a call as a deny or ask
 * rule does, by any part of it, so nothing it names runs unsaved.
 */
function afterHolds(call: PolicyCall, rules: readonly Prepared[], ctx: PolicyContext): Decision {
  const audits = ofBehavior(rules, 'audit').filter((rule) => firstMatch([rule], call, ctx) !== undefined)
  const allows = ofBehavior(rules, 'allow').filter((rule) => !beyondHold(rule, call))
  const base = afterRules(call, [...audits.map(asAllow), ...allows], ctx)
  return audits[0] === undefined ? base : audited(audits[0], base)
}

function afterRules(call: PolicyCall, allows: readonly Prepared[], ctx: PolicyContext): Decision {
  const risk = unsafe(call, ctx)
  if (risk === 'critical') {
    return decision('ask', 'safety', REASONS.removesRoot.text)
  }
  if (risk === 'protected') {
    return decision(protectedWrite(ctx), 'safety', REASONS.writesCode.text)
  }
  if (risk === 'linked') {
    const verdict = protectedWrite(ctx) === 'defer' ? 'ask' : protectedWrite(ctx)
    return decision(verdict, 'safety', REASONS.symlinkWrite.text)
  }
  if (ctx.mode === 'plan' && call.kind === 'edit') {
    return decision('ask', 'plan', REASONS.planMode.text)
  }
  const allow = allowRule(call, allows, ctx)
  if (allow !== undefined) {
    return decision('allow', 'allow-rule', 'An allow rule matches', allow)
  }
  return readsOnly(call, ctx) ? decision('allow', 'read-only', "It only reads, by Seti's list") : byMode(call, ctx)
}

/**
 * Seti's decision on one tool call: guards, then deny, review and ask rules, then what no rule
 * may approve, then audit and allow rules, then the mode. It never allows a call it cannot read:
 * a shell line over the size bound is asked without being read, and one it reads only in part is
 * asked after deny and ask rules matched what it did read.
 */
export function decide(call: PolicyCall, ctx: PolicyContext): Decision {
  if (call.command !== undefined && tooLong(call.command)) {
    return decision('ask', 'unreadable', TOO_LONG)
  }
  const refused = ctx.guard?.(call) ?? null
  if (refused !== null) {
    return decision('deny', 'guard', refused)
  }
  return byRules(call, ctx)
}

function byRules(call: PolicyCall, ctx: PolicyContext): Decision {
  const rules = prepare(ctx.rules)
  const deny = firstMatch(ofBehavior(rules, 'deny'), call, ctx)
  if (deny !== undefined) {
    return decision('deny', 'deny-rule', 'A deny rule matches', deny)
  }
  const review =
    call.mcp === undefined ? undefined : ofBehavior(rules, 'review').find((p) => reviews(p.rule.text, call.name))
  if (review !== undefined) {
    return decision('review', 'review-rule', REASONS.reviewRule.text, review)
  }
  const ask = firstMatch(ofBehavior(rules, 'ask'), call, ctx)
  if (ask !== undefined) {
    return decision('ask', 'ask-rule', REASONS.askRule.text, ask)
  }
  const unread = call.command === undefined ? null : unreadable(call.command)
  if (unread !== null) {
    return decision('ask', 'unreadable', unread)
  }
  if (call.kind === 'question') {
    return decision('ask', 'question', REASONS.question.text)
  }
  if (call.name === 'ExitPlanMode') {
    return decision('ask', 'plan', REASONS.plan.text)
  }
  return afterHolds(call, rules, ctx)
}
