import { errorText } from '@/api'
import { useSingleFlight } from '@/hooks/useSingleFlight'

/** How an answer ended: what it did, for a short outcome line, or why it failed. */
export type Settled = { ok: true; text: string } | { ok: false; text: string }

/** Whether the answer buttons act yet, and the guard every answer passes. */
export interface AnswerGate {
  armed: boolean
  guard: (act: () => void) => () => void
}

/** Runs one answer at a time, only once armed, and reports how it settled. */
export function useAnswer(onSettled: (settled: Settled) => void, gate: AnswerGate) {
  const [busy, flight] = useSingleFlight()
  const send = async (post: () => Promise<unknown>, outcome: string) => {
    try {
      await post()
      onSettled({ ok: true, text: outcome })
      return true
    } catch (e) {
      onSettled({ ok: false, text: errorText(e) })
      return false
    }
  }
  const run = (post: () => Promise<unknown>, outcome: string) => {
    gate.guard(() => {
      void flight(async () => send(post, outcome))
    })()
  }
  return { busy, run }
}
