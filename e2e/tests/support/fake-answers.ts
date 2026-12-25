import type { StepActor } from './fake-steps.js'

/** What a prompt asks for to have the agent go on working after its call, until answers join. */
export const WORK_ON_PROMPT = 'work on the docs until the answers come'
/** What the agent says while it works on and its question waits. */
export const WORKING_REPLY = 'Writing the docs while the question waits.'

const FRAME = /<seti-answer ask="[^"]+" answered_by="[^"]+">\n([\s\S]*?)\n<\/seti-answer>/g
const POLL_MS = 20

interface Frame {
  question_by_agent: { prompt: string }
  multi_select: boolean
  user_picked?: string[]
  user_wrote?: string | null
}

/** One answer as a question call used to return it: the picks of a multiple choice, else one. */
function valueOf(frame: Frame): string | string[] {
  const wrote = frame.user_wrote ?? null
  const given = [...(frame.user_picked ?? []), ...(wrote === null ? [] : [wrote])]
  return frame.multi_select ? given : (given.at(-1) ?? 'dismissed')
}

/** The answers Seti's frames in a message carry, by question, or null when it carries none. */
export function answersIn(text: string): Record<string, string | string[]> | null {
  const frames = [...text.matchAll(FRAME)].map(([, body]) => JSON.parse(body ?? '{}') as Frame)
  if (frames.length === 0) {
    return null
  }
  return Object.fromEntries(frames.map((frame) => [frame.question_by_agent.prompt, valueOf(frame)]))
}

/** What the agent says once Seti's answers reach it, which a test reads back as JSON. */
export const ANSWERS_REPLY = 'Using the answers from Seti: '
export const answersReply = (answers: Record<string, string | string[]>) => `${ANSWERS_REPLY}${JSON.stringify(answers)}`

const sleep = async (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Works on after the call, taking what joins the turn, until Seti's answers arrive in it. */
async function workUntilAnswered(actor: StepActor): Promise<void> {
  actor.assistant([{ type: 'text', text: WORKING_REPLY }])
  while (!actor.ended()) {
    const answers = actor
      .joined()
      .map(answersIn)
      .find((found) => found !== null)
    if (answers !== undefined) {
      actor.assistant([{ type: 'text', text: answersReply(answers) }])
      return
    }
    await sleep(POLL_MS)
  }
}

/** What a turn does once its server call returned, if anything. */
export type Then = (() => Promise<void>) | null

/** A turn that works on after its server call until Seti's answers join it, else nothing. */
export const workAfter = (prompt: string, actor: StepActor): Then =>
  prompt.includes(WORK_ON_PROMPT) ? async () => workUntilAnswered(actor) : null
