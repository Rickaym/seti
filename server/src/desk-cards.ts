import { DESK_CARD_LIMITS, deskCardInput, linkHost, type DeskCardInput } from '@seti/shared'
import type { z } from 'zod'
import { audit } from './audit.js'
import { now } from './db.js'
import { getDesk } from './desks.js'
import { describeIssues } from './http.js'
import { ToolRefusal } from './seti-tools/tool.js'
import { deskCards } from './store/desk-cards.js'
import { deskSubmissions } from './store/desk-submissions.js'
import { desks } from './store/desks.js'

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

/**
 * Counts this call against the turn's cap; past it the call is refused, audited only the first
 * time, so a looping agent cannot fill the audit log.
 */
async function countCall(caller: { id: string; title: string }): Promise<void> {
  const calls = await desks.countCall(caller.id)
  const cap = DESK_CARD_LIMITS.callsPerTurn
  if (calls <= cap) {
    return
  }
  const message = `A turn makes at most ${String(cap)} show_card calls; carry on in your chat.`
  if (calls === cap + 1) {
    await refuse(caller.id, caller.title, 'turn:limit', message)
  }
  throw new ToolRefusal(`Nothing was shown. ${message}`)
}

/** The blocks as Seti keeps them: each link with the host a client shows beside its label. */
const storedBlocks = (card: DeskCardInput) =>
  card.blocks.map((block) => (block.kind === 'link' ? { ...block, host: linkHost(block.url) } : block))

/**
 * Shows a card on the calling agent's desk, or in place of an earlier one. The card is checked
 * whole first; a refused one shows nothing and tells the agent why.
 */
export async function showCard(caller: { id: string; title: string }, args: unknown, callId: string | null) {
  const { desk, enabled } = await getDesk(caller.id)
  if (desk === null || !enabled) {
    throw new ToolRefusal('Your desk is off, so nothing was shown; only the user turns it on.')
  }
  await countCall(caller)
  const parsed = deskCardInput.safeParse(args)
  if (!parsed.success) {
    return refuse(caller.id, caller.title, reasonsOf(parsed.error), describeIssues(parsed.error))
  }
  const card = parsed.data
  const known = new Set(desk.definition.fields.map((field) => field.id))
  const missing = unknownField(card, known)
  if (missing !== null) {
    const message = `The desk has no field ${missing}; ask only for its own fields.`
    return refuse(caller.id, caller.title, 'ask.fields:unknown', message)
  }
  const { replaces, ...rest } = card
  const shown = { ...rest, blocks: storedBlocks(card) }
  const at = now()
  const submission = (await deskSubmissions.running(caller.id))?.id ?? null
  let id = replaces ?? 0
  if (replaces === undefined) {
    id = await deskCards.add(caller.id, { card: shown, callId, submission, at }, DESK_CARD_LIMITS.kept)
  } else if (!(await deskCards.replace(caller.id, replaces, { card: shown, submission, at }))) {
    const message = `Your desk has no card ${String(replaces)} for the submission this turn answers.`
    return refuse(caller.id, caller.title, 'replaces:unknown', message)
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
      ...(submission === null ? {} : { submission }),
      blocks: shown.blocks.map((block) => block.kind).join(', '),
      chars: JSON.stringify(shown).length,
    },
  })
  return {
    card_id: id,
    text: replaces === undefined ? `Card ${String(id)} is on your desk.` : `Card ${String(id)} changed.`,
  }
}
