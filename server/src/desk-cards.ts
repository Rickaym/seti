import { DESK_CARD_LIMITS, deskCardInput, type DeskCardInput } from '@seti/shared'
import type { z } from 'zod'
import { audit } from './audit.js'
import { now } from './db.js'
import { getDesk } from './desks.js'
import { describeIssues } from './http.js'
import { ToolRefusal } from './seti-tools/tool.js'
import { deskCards } from './store/desk-cards.js'

/** Where a refused card went wrong, as paths and zod codes only, never the agent's text. */
const reasonsOf = (error: z.ZodError) =>
  error.issues.map((issue) => `${issue.path.length === 0 ? 'card' : issue.path.join('.')}:${issue.code}`).join(', ')

async function refuse(taskId: string, title: string, reasons: string, message: string): Promise<never> {
  await audit.record({
    actor: 'user',
    kind: 'task.desk_card_refused',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Refused a card task "${title}" tried to show on its desk`,
    detail: { title, reasons },
  })
  throw new ToolRefusal(`Nothing was shown. ${message}`)
}

/** The fields a card asks for, each one the desk has; the reason when one is not. */
function unknownField(card: DeskCardInput, known: ReadonlySet<string>): string | null {
  if (card.ask === undefined || !('fields' in card.ask)) {
    return null
  }
  return card.ask.fields.find((id) => !known.has(id)) ?? null
}

/** Why the card cannot go on the desk now, or null when it can. */
async function blocked(taskId: string, card: DeskCardInput, known: ReadonlySet<string>) {
  const missing = unknownField(card, known)
  if (missing !== null) {
    return { reasons: 'ask.fields:unknown', message: `The desk has no field ${missing}; ask only for its own fields.` }
  }
  if (card.replaces === undefined && (await deskCards.thisTurn(taskId)) >= DESK_CARD_LIMITS.perTurn) {
    const most = String(DESK_CARD_LIMITS.perTurn)
    return { reasons: 'turn:limit', message: `A turn shows at most ${most} cards; replace one instead.` }
  }
  return null
}

/**
 * Shows a card on the calling agent's desk, or in place of an earlier one. The card is checked
 * whole first; a refused one shows nothing and tells the agent why.
 */
export async function showCard(caller: { id: string; title: string }, args: unknown, callId: string | null) {
  const { desk, enabled } = await getDesk(caller.id)
  if (desk === null || !enabled) {
    throw new ToolRefusal('Your desk is off, so nothing was shown; only the user turns it on.')
  }
  const parsed = deskCardInput.safeParse(args)
  if (!parsed.success) {
    return refuse(caller.id, caller.title, reasonsOf(parsed.error), describeIssues(parsed.error))
  }
  const card = parsed.data
  const known = new Set(desk.definition.fields.map((field) => field.id))
  const stop = await blocked(caller.id, card, known)
  if (stop !== null) {
    return refuse(caller.id, caller.title, stop.reasons, stop.message)
  }
  const { replaces, ...shown } = card
  const at = now()
  let id = replaces ?? 0
  if (replaces === undefined) {
    id = await deskCards.add(caller.id, { card: shown, callId, at }, DESK_CARD_LIMITS.kept)
  } else if (!(await deskCards.replace(caller.id, replaces, shown, at))) {
    return refuse(caller.id, caller.title, 'replaces:unknown', `Your desk has no card ${String(replaces)}.`)
  }
  await audit.record({
    actor: 'user',
    kind: 'task.desk_card_shown',
    subject_type: 'task',
    subject_id: caller.id,
    summary: `Showed card ${String(id)} on the desk of task "${caller.title}"`,
    detail: {
      title: caller.title,
      card: id,
      ...(replaces === undefined ? {} : { replaces }),
      blocks: shown.blocks.map((block) => block.kind).join(', '),
      chars: JSON.stringify(shown).length,
    },
  })
  return {
    card_id: id,
    text: replaces === undefined ? `Card ${String(id)} is on your desk.` : `Card ${String(id)} changed.`,
  }
}
