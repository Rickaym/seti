import { z } from 'zod'
import { connectionEnv, connectionHost, connectionValue } from './connections.js'

/**
 * How a question is answered: a pick between options, Yes/No buttons for a yes/no pair, or a
 * masked field for a secret an agent asked for with ask_secret.
 */
export const QUESTION_KINDS = ['choice', 'yes_no', 'secret'] as const
export type QuestionKind = (typeof QUESTION_KINDS)[number]

/** Open questions hold their agent's tool call; the rest are settled. */
export const QUESTION_STATUSES = ['open', 'answered', 'dismissed', 'expired'] as const
export type QuestionStatus = (typeof QUESTION_STATUSES)[number]

/** Who answered: the user in Seti, the EA passing on what the user said, or Away for the user. */
export const QUESTION_ANSWERERS = ['user', 'ea', 'away'] as const
export type QuestionAnswerer = (typeof QUESTION_ANSWERERS)[number]

export const QUESTION_HEADER_MAX = 60
export const QUESTION_PROMPT_MAX = 4000
export const QUESTION_OPTIONS_MAX = 8
export const QUESTION_LABEL_MAX = 200
export const QUESTION_DESCRIPTION_MAX = 1000
/** The longest answer in the user's own words. */
export const QUESTION_OTHER_MAX = 2000
/** The most questions one Submit all sends. */
export const QUESTIONS_PER_SUBMIT = 100

export interface QuestionOption {
  label: string
  description: string | null
}

/** The options the user picked and their own words, if any. */
export interface QuestionAnswer {
  selected: string[]
  other: string | null
}

/** Where a secret goes: a file only Seti's user reads, or the secret store for a sandboxed agent. */
export const SECRET_DELIVERIES = ['file', 'secret_store'] as const
export type SecretDelivery = (typeof SECRET_DELIVERIES)[number]

/** What a secret question asks for; the value itself is never stored with it. */
export interface QuestionSecret {
  /** The variable-style name, such as AZURE_SPEECH_KEY. */
  name: string
  /** The hosts the secret store sends it to; empty for a file. */
  hosts: string[]
  delivery: SecretDelivery
  /** Why the agent asks again for a variable its credential already has; absent on a first ask. */
  reason?: string
  /**
   * Added for the user's view while the connection holds a value: the connection a Save replaces
   * and how many other agents use it. Agents never get it.
   */
  replaces?: SecretReplacement
}

/** The stored value a secret question's answer replaces, without the value. */
export interface SecretReplacement {
  connection: string
  others: number
}

export const SECRET_PURPOSE_MAX = 300
export const SECRET_REASON_MAX = 200
export const SECRET_HOSTS_MAX = 5

/** What an agent's ask_secret call takes. */
export const askSecretInput = z.object({
  name: connectionEnv,
  purpose: z.string().trim().min(1).max(SECRET_PURPOSE_MAX),
  hosts: z.array(connectionHost).max(SECRET_HOSTS_MAX).default([]),
  reason: z.string().trim().min(1).max(SECRET_REASON_MAX).optional(),
})
export type AskSecretInput = z.infer<typeof askSecretInput>

/** The most questions one ask_question call holds, and the options each one offers. */
const ASKED_QUESTIONS_MAX = 4
const ASKED_OPTIONS_MIN = 2
const ASKED_OPTIONS_MAX = 4

const askedOption = z.object({
  label: z.string().trim().min(1).max(QUESTION_LABEL_MAX),
  description: z.string().trim().max(QUESTION_DESCRIPTION_MAX).optional(),
})

const askedQuestion = z.object({
  question: z.string().trim().min(1).max(QUESTION_PROMPT_MAX),
  header: z.string().trim().min(1).max(QUESTION_HEADER_MAX),
  options: z.array(askedOption).min(ASKED_OPTIONS_MIN).max(ASKED_OPTIONS_MAX),
  multiSelect: z.boolean().default(false),
})

/** What an agent's ask_question call takes, the one shape agents on every runtime ask in. */
export const askQuestionInput = z.object({
  questions: z.array(askedQuestion).min(1).max(ASKED_QUESTIONS_MAX),
})
export type AskQuestionInput = z.infer<typeof askQuestionInput>

/**
 * The value the user enters for a secret question, sent to its own route only, and the variable
 * name the user chose for it on a first ask; absent keeps the name the agent asked for.
 */
export const supplySecretInput = z.object({ value: connectionValue, name: connectionEnv.optional() })
export type SupplySecretInput = z.infer<typeof supplySecretInput>

export const secretQuestionParams = z.object({ id: z.uuid() })

/** The agent a supplied secret let go on. */
export interface SupplySecretResult {
  task_id: string
  task_title: string
}

/** One question an agent asked through AskUserQuestion or ask_secret; its group is the one call. */
export interface Question {
  id: string
  group_id: string
  task_id: string
  task_title: string
  /** The subagent that asked, or null for the agent itself. */
  subagent_id: string | null
  tool_use_id: string
  position: number
  header: string
  prompt: string
  kind: QuestionKind
  multi: boolean
  options: QuestionOption[]
  /** What a secret question asks for; null for every other kind. */
  secret: QuestionSecret | null
  /** The MCP server whose question this is, in its own words; null for the agent's own. */
  server: string | null
  status: QuestionStatus
  answer: QuestionAnswer | null
  answered_by: QuestionAnswerer | null
  created_at: string
  settled_at: string | null
  /**
   * Set on the question list for an ask_question the user settled whose answers its agent has not
   * read yet; they go with its next step or turn.
   */
  unread_by_agent?: true
}

/** What Seti puts before the runtime's call id on the questions of an ask_question call. */
export const ASK_ID_PREFIX = 'ask_question:'

/**
 * Whether the question is an agent's ask_question: its call returned at once, no call ever
 * waits on it, and its answers reach the agent as Seti's update. Its group id is not marked.
 */
export const isAsyncAsk = (question: Pick<Question, 'kind' | 'server' | 'tool_use_id'>): boolean =>
  question.kind !== 'secret' && question.server === null && question.tool_use_id.startsWith(ASK_ID_PREFIX)

const NO = new Set(['no', 'nope'])
const YES = new Set(['yes', 'yep'])

const plainLabel = (label: string) => {
  const text = label.trim().toLowerCase()
  return text.endsWith('.') || text.endsWith('!') ? text.slice(0, -1) : text
}

/** Whether the options are exactly a yes and a no, which the UI shows as Yes/No buttons. */
export function isYesNo(options: readonly Pick<QuestionOption, 'label'>[]): boolean {
  const labels = options.map((option) => plainLabel(option.label))
  return labels.length === 2 && labels.some((label) => YES.has(label)) && labels.some((label) => NO.has(label))
}

/** The answer as one line: the picked options, then the user's own words. */
export function answerText(answer: QuestionAnswer): string {
  return [...answer.selected, ...(answer.other === null ? [] : [answer.other])].join(', ')
}

const otherText = z
  .string()
  .trim()
  .max(QUESTION_OTHER_MAX)
  .nullable()
  .default(null)
  .transform((text) => (text === '' ? null : text))

export const questionAnswerItem = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('answer'),
    id: z.uuid(),
    selected: z.array(z.string().min(1).max(QUESTION_LABEL_MAX)).max(QUESTION_OPTIONS_MAX).default([]),
    other: otherText,
  }),
  z.object({ action: z.literal('dismiss'), id: z.uuid() }),
])
export type QuestionAnswerItem = z.infer<typeof questionAnswerItem>

/** Answers and dismissals sent in one go, as Submit all and the EA send them. */
export const answerQuestionsInput = z.object({
  items: z.array(questionAnswerItem).min(1).max(QUESTIONS_PER_SUBMIT),
})
export type AnswerQuestionsInput = z.infer<typeof answerQuestionsInput>

/** What one send did: how many it answered and dismissed, and the agents it let go on. */
export interface AnswerQuestionsResult {
  answered: number
  dismissed: number
  /** Questions that were no longer open, as when their agent stopped waiting. */
  skipped: number
  /** Agents whose settled questions went back to them: to the waiting call, or as Seti's update. */
  resumed: { task_id: string; task_title: string }[]
}

export const questionListQuery = z.object({
  task_id: z
    .string()
    .regex(/^[\w-]{1,100}$/)
    .optional(),
  /** Every status, newest first, for one agent's transcript; open ones oldest first otherwise. */
  all: z.enum(['true', 'false']).optional(),
})
