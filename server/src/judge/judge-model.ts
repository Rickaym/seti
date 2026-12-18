import type { Task } from '@seti/shared'

/** Claude's fastest model Seti knows; the judge never runs on the agent's own model or runtime. */
export const JUDGE_MODEL = 'claude-haiku-5-5'

/** How long the judge may take over one call, waiting for an earlier one included. */
export const JUDGE_TIMEOUT_MS = 15_000

/** One question to the judge: its fixed system text and the prompt for one call. */
interface JudgeRequest {
  system: string
  prompt: string
}

/** Answers a judge request with the model's text; the judge validates it. */
export type JudgeModel = (task: Task, request: JudgeRequest, signal: AbortSignal) => Promise<string>

/** The judge's model call and how long it may take. */
interface Judge {
  model: JudgeModel
  timeoutMs: number
}

/** Until the server sets the one-shot judge, every call the judge would take asks the user. */
const unset: JudgeModel = async () => Promise.reject(new Error("Seti's judge has no model"))

let judge: Judge = { model: unset, timeoutMs: JUDGE_TIMEOUT_MS }

/** The model call the judge makes now and its time limit. */
export const currentJudge = (): Judge => judge

/** Sets the model call and its time limit: the server's one-shot, or a test's fake. */
export function setJudgeModel(model: JudgeModel, timeoutMs = JUDGE_TIMEOUT_MS): void {
  judge = { model, timeoutMs }
}
