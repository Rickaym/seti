import type { PermissionRequest } from '@seti/shared'
import { Fold } from '@/components/Fold'
import { Markdown } from '@/components/Markdown'
import { CallBlock } from '@/components/requests/CallBlock'
import { ScriptSteps } from '@/components/requests/ScriptSteps'
import { callJson, isPlan } from '@/lib/request-call'
import { CALM_CODE } from '@/panels/tasks/calm-classes'

function planText(request: PermissionRequest): string | null {
  try {
    const input = JSON.parse(request.input) as { plan?: unknown }
    return typeof input.plan === 'string' ? input.plan : null
  } catch {
    return null
  }
}

/** Whether the call folds under a line, a plan or one Seti states in words, or shows in place. */
const folds = (request: PermissionRequest) =>
  isPlan(request) || (request.plain !== null && request.plain.steps === null)

/** The call in readable form and what to call it: a plan, its steps or the line as written. */
function readableOf(request: PermissionRequest) {
  const plan = isPlan(request) ? planText(request) : null
  const steps = request.plain?.steps ?? null
  if (plan !== null) {
    const readable = <Markdown text={plan} className="font-sans break-normal whitespace-normal" />
    return { readable, noun: 'plan' }
  }
  if (steps !== null) {
    return { readable: <ScriptSteps steps={steps} />, noun: 'steps' }
  }
  const noun = request.tool_name === 'Bash' ? 'command' : 'call'
  return { readable: request.summary === '' ? null : <code>{request.summary}</code>, noun }
}

/** The line a folded call sits under: the plan, the command, or a tool call's details. */
function foldLabel(request: PermissionRequest): string {
  if (isPlan(request)) {
    return 'Plan'
  }
  return request.tool_name.startsWith('mcp__') || request.kind === 'egress' ? 'Details' : 'Command'
}

/**
 * The call as one block with its JSON toggle: in place where Seti has no words for it or lists
 * its steps, else folded under Seti's words. `folded` picks which of the two places renders.
 */
export function RequestCall({ request, folded }: { request: PermissionRequest; folded: boolean }) {
  if (folds(request) !== folded) {
    return null
  }
  const block = <CallBlock {...readableOf(request)} json={callJson(request)} className={CALM_CODE} />
  return folded ? (
    <Fold summary={foldLabel(request)} open={isPlan(request)}>
      <div className="mt-1">{block}</div>
    </Fold>
  ) : (
    block
  )
}
