import type { AnswerQuestionsResult, QuestionAnswerItem, SupplySecretResult } from '@seti/shared'
import { useRef, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { refreshRequests } from '@/hooks/useRequests'
import { toast } from '@/lib/toast'
import { sentSummary } from '@/panels/questions/drafts'
import { answerQuestions } from '@/panels/requests/answer'

/** A secret the user entered, which goes only to its question's own route. */
export interface SecretEntry {
  id: string
  value: string
}

const NOTHING: AnswerQuestionsResult = { answered: 0, dismissed: 0, skipped: 0, resumed: [] }

/** Sends each secret to its own route, one at a time, adding each that went to `sent`. */
async function sendSecrets(secrets: readonly SecretEntry[], sent: string[]): Promise<SupplySecretResult[]> {
  const resumed: SupplySecretResult[] = []
  for (const secret of secrets) {
    resumed.push(
      await apiPost<SupplySecretResult>(`/questions/${encodeURIComponent(secret.id)}/secret`, { value: secret.value }),
    )
    sent.push(secret.id)
  }
  return resumed
}

/** One result for the secrets and the answers that went out together. */
function merged(answers: AnswerQuestionsResult, secrets: number, resumed: readonly SupplySecretResult[]) {
  const agents = [...answers.resumed]
  for (const agent of resumed) {
    if (!agents.some((known) => known.task_id === agent.task_id)) {
      agents.push(agent)
    }
  }
  return { ...answers, answered: answers.answered + secrets, resumed: agents }
}

/** Sends secrets, answers and dismissals, and says what went out; `onSent` gets the ids that did. */
export function useSend(onSent: (ids: readonly string[]) => void) {
  const [sending, setSending] = useState(false)
  const [summary, setSummary] = useState<string | null>(null)
  const inFlight = useRef(false)
  const send = async (items: QuestionAnswerItem[], secrets: readonly SecretEntry[] = []): Promise<void> => {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setSending(true)
    const sent: string[] = []
    try {
      const resumed = await sendSecrets(secrets, sent)
      const answers = items.length === 0 ? NOTHING : await answerQuestions(items)
      sent.push(...items.map((item) => item.id))
      setSummary(sentSummary(merged(answers, resumed.length, resumed)))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      onSent(sent)
      inFlight.current = false
      setSending(false)
      refreshRequests()
    }
  }
  return { send, sending, summary }
}
