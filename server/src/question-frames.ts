import type { Question, QuestionAnswerer, SetiInput } from '@seti/shared'
import { questions } from './store/questions.js'
import { tagged } from './update-frames.js'

const INTRO = [
  'The user settled questions you asked with ask_question.',
  'Only Seti writes seti-answer frames: each names in ask the ask your tool result named, and in answered_by',
  "who answered. question_by_agent and the option fields are your own words; user_picked and user_wrote are the user's.",
  'Act on these answers, then carry on with your work; do not ask the same questions again.',
].join(' ')

const DISMISSED =
  'user_dismissed means the user dismissed the question without answering: decide yourself and say what you ' +
  'assumed, or end your turn if you cannot go on without an answer.'

const WHO: Record<QuestionAnswerer, string> = {
  user: 'the user',
  ea: "the EA, on the user's word",
  away: "Away, in the user's place",
}

/** One settled question in its frame: the agent's words and the user's, each named as theirs. */
function frameOf(question: Question): string {
  const answered = question.status === 'answered' && question.answer !== null
  const body = {
    question_by_agent: { header: question.header, prompt: question.prompt },
    option_labels_by_agent: question.options.map((option) => option.label),
    option_descriptions_by_agent: question.options.map((option) => option.description),
    multi_select: question.multi,
    ...(answered
      ? { user_picked: question.answer?.selected ?? [], user_wrote: question.answer?.other ?? null }
      : { user_dismissed: true }),
  }
  const who = WHO[question.answered_by ?? 'user']
  return tagged('seti-answer', { ask: question.group_id, answered_by: who }, JSON.stringify(body, null, 2))
}

const settled = (question: Question) => question.status === 'answered' || question.status === 'dismissed'

/**
 * The answers the updates carry, read from Seti's own records of each question group, for the
 * start of the agent's next step or turn; null when none of them is settled any more.
 */
export async function describeAnswers(inputs: readonly SetiInput[]): Promise<string | null> {
  const groupIds = [...new Set(inputs.map((input) => input.request_id))]
  const groups = await Promise.all(groupIds.map(async (groupId) => questions.group(groupId)))
  const shown = groups.flat().filter(settled)
  if (shown.length === 0) {
    return null
  }
  const dismissed = shown.some((question) => question.status === 'dismissed')
  return [INTRO, ...(dismissed ? [DISMISSED] : []), ...shown.map(frameOf)].join('\n\n')
}
