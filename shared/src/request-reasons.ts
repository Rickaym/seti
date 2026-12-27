import { RUNTIME_NAMES } from './runtimes/picks.js'

/**
 * The fixed reason lines Seti gives a permission request. `routine` marks a line that says only
 * why Seti asks for that kind of call, the same every time, so a card keeps it in its info; any
 * other line, and any text not listed here, stays on the card.
 */
export const REQUEST_REASONS = {
  noRule: { text: 'No rule allows it', routine: true },
  reviewRule: { text: 'A review rule holds it for the user', routine: true },
  reviewHeld: { text: 'A review rule holds this call for you to check, and edit, before it runs', routine: true },
  askRule: { text: 'An ask rule matches', routine: true },
  auditMore: { text: 'Your Audit rule names this call, but could not let all of it run', routine: true },
  auditAnswers: { text: 'Your Audit rule names this call, but you answer each call of this agent', routine: true },
  auditUnsaved: { text: 'Your Audit rule names this call, but Seti could not save it to look over', routine: false },
  auditMoved: { text: 'The branch this merges into changed while Seti saved it to look over', routine: false },
  auditPlans: { text: 'Your Audit rule names this call, but Seti could not tell if the agent plans', routine: false },
  question: { text: 'Only the user answers a question', routine: true },
  plan: { text: 'Only the user approves a plan', routine: true },
  planMode: { text: 'Plan mode edits nothing until the user approves the plan', routine: true },
  hostAsks: { text: 'Seti asks before each call of a server on this machine that no rule allows', routine: true },
  noAllowRule: { text: "No allow rule and nothing on Seti's read-only list covers this call", routine: true },
  symlinkEdit: { text: 'A symlink leads the edit out of the working directories', routine: false },
  removesRoot: { text: 'It removes the root, home, a top-level or a working directory', routine: false },
  writesCode: { text: 'It writes repository state or configuration that runs code', routine: false },
  symlinkWrite: { text: 'A symlink leads the write to repository state or configuration', routine: false },
} as const satisfies Record<string, { text: string; routine: boolean }>

const ASK_RULE_PREFIXES = { own: 'Your Ask rule holds this: ', seti: "Seti's Ask rule holds this: " } as const

/** The reason line naming the Ask rule that holds a call, the user's own or one of Seti's. */
export const askRuleReason = (rule: string, builtIn: boolean): string =>
  `${builtIn ? ASK_RULE_PREFIXES.seti : ASK_RULE_PREFIXES.own}${rule}`

/** The reason line of a runtime whose agents ask about every call while Seti's rules are off. */
export const everyCallReason = (runtime: string): string =>
  `${runtime} agents ask before every command, edit and tool call`

const ROUTINE_TEXTS: ReadonlySet<string> = new Set([
  ...Object.values(REQUEST_REASONS)
    .filter((reason) => reason.routine)
    .map((reason) => reason.text),
  ...Object.values(RUNTIME_NAMES).map(everyCallReason),
])

/**
 * Whether a request's reason line is routine. An egress write's line also names whose PR it is
 * and which process sent it, so it always stays on the card.
 */
export function routineReason(request: { reason: string | null; kind: string }): boolean {
  const { reason, kind } = request
  if (reason === null || kind === 'egress') {
    return false
  }
  return ROUTINE_TEXTS.has(reason) || Object.values(ASK_RULE_PREFIXES).some((prefix) => reason.startsWith(prefix))
}
