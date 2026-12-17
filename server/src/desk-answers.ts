import {
  DESK_SUBMISSION_LIMITS,
  deskAsk,
  fieldValues,
  submissionValues,
  type DeskDefinition,
  type DeskSubmissionInput,
} from '@seti/shared'
import { describeIssues, HttpError } from './http.js'
import { deskCards } from './store/desk-cards.js'
import { deskSubmissions } from './store/desk-submissions.js'

/** The prefix of the stored action of an answer to a card, before the card's id. */
export const CARD_ACTION = 'card:'

/** What a submission does once checked: its stored action, its label, its values and its card. */
interface Checked {
  action: string
  label: string
  values: Record<string, unknown>
  /** The card it answers, for an answer to one. */
  card?: number
}

function parsedValues(schema: ReturnType<typeof fieldValues>['schema'], values: unknown): Record<string, unknown> {
  const parsed = schema.safeParse(values ?? {})
  if (!parsed.success) {
    throw new HttpError(400, describeIssues(parsed.error))
  }
  return parsed.data
}

const cardTitle = (card: unknown) =>
  typeof card === 'object' && card !== null && 'title' in card ? String(card.title) : 'a card'

/**
 * An answer to a card: only the desk's newest card that asks takes one, from the person whose
 * submission it answers when it answers one; a choice of its own, or the fields it asks for.
 */
async function checkedAnswer(
  taskId: string,
  definition: DeskDefinition,
  input: Exclude<DeskSubmissionInput, { action: string }>,
  person: string,
): Promise<Checked> {
  const card = await deskCards.get(taskId, input.card)
  if (card === undefined) {
    throw new HttpError(404, `This desk has no card ${String(input.card)}`)
  }
  if (card.answered) {
    throw new HttpError(409, 'This card was answered already')
  }
  if ((await deskCards.latestAsking(taskId)) !== card.id) {
    throw new HttpError(409, 'This card no longer takes answers; use the form below')
  }
  if (card.submission_id !== null && (await deskSubmissions.personOf(card.submission_id)) !== person) {
    throw new HttpError(403, 'This card answers someone else')
  }
  const stored = card.card as { ask?: unknown }
  const ask = deskAsk.parse(stored.ask)
  const label = `Reply to "${cardTitle(card.card)}"`
  if ('choice' in input) {
    if (!('choices' in ask) || !ask.choices.includes(input.choice)) {
      throw new HttpError(400, 'Pick one of the choices on the card')
    }
    return { action: `${CARD_ACTION}${String(card.id)}`, label, values: { choice: input.choice }, card: card.id }
  }
  if (!('fields' in ask)) {
    throw new HttpError(400, 'This card asks for a choice, not fields')
  }
  const values = parsedValues(fieldValues(definition, ask.fields).schema, input.values)
  return { action: `${CARD_ACTION}${String(card.id)}`, label, values, card: card.id }
}

/** The submission checked against the stored desk: an action and its fields, or a card's answer. */
export async function checkedSubmission(
  taskId: string,
  definition: DeskDefinition,
  input: DeskSubmissionInput,
  person: string,
): Promise<Checked> {
  let checked: Checked
  if ('action' in input) {
    const found = submissionValues(definition, input.action)
    if (found === null) {
      throw new HttpError(400, `This desk has no action ${input.action}`)
    }
    checked = { action: found.action.id, label: found.action.label, values: parsedValues(found.schema, input.values) }
  } else {
    checked = await checkedAnswer(taskId, definition, input, person)
  }
  if (JSON.stringify(checked.values).length > DESK_SUBMISSION_LIMITS.bytes) {
    throw new HttpError(413, `A submission holds at most ${String(DESK_SUBMISSION_LIMITS.bytes)} characters`)
  }
  return checked
}
