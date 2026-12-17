import type { AnswerQuestionsResult, QuestionAnswerItem, SupplySecretResult } from '@seti/shared'
import { useRef, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { refreshRequests } from '@/hooks/useRequests'
import { toast } from '@/lib/toast'
import { sentSummary } from '@/panels/questions/drafts'
import { answerQuestions } from '@/panels/requests/answer'

/** A secret the user entered, which goes only to its question's own route, and its new name. */
export interface SecretEntry {
  id: string
  value: string
  name?: string
}

/** A secret send Seti refused, so its card can say why next to the name and value. */
class SecretRefused extends Error {
  readonly id: string
  constructor(id: string, cause: unknown) {
    super(errorText(cause))
    this.id = id
  }
}

const NOTHING: AnswerQuestionsResult = { answered: 0, dismissed: 0, skipped: 0, resumed: [] }

/** Sends each secret to its own route, one at a time, adding each that went to `sent`. */
async function sendSecrets(secrets: readonly SecretEntry[], sent: string[]): Promise<SupplySecretResult[]> {
  const resumed: SupplySecretResult[] = []
  for (const { id, value, name } of secrets) {
    const body = name === undefined ? { value } : { value, name }
    try {
      resumed.push(await apiPost<SupplySecretResult>(`/questions/${encodeURIComponent(id)}/secret`, body))
    } catch (e) {
      throw new SecretRefused(id, e)
    }
    sent.push(id)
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

/**
 * Sends secrets, answers and dismissals, and says what went out; `onSent` gets the ids that did.
 * A send made while another is out waits its turn; ids already on their way are not sent twice.
 */
export function useSend(onSent: (ids: readonly string[]) => void) {
  const [sending, setSending] = useState(false)
  const [summary, setSummary] = useState<string | null>(null)
  const [refused, setRefused] = useState<Record<string, string>>({})
  const queue = useRef<Promise<void>>(Promise.resolve())
  const out = useRef(new Set<string>())
  const sendNow = async (items: QuestionAnswerItem[], secrets: readonly SecretEntry[]): Promise<void> => {
    setSending(true)
    setRefused({})
    const sent: string[] = []
    try {
      const resumed = await sendSecrets(secrets, sent)
      const answers = items.length === 0 ? NOTHING : await answerQuestions(items)
      sent.push(...items.map((item) => item.id))
      setSummary(sentSummary(merged(answers, resumed.length, resumed)))
    } catch (e) {
      if (e instanceof SecretRefused) {
        setRefused({ [e.id]: e.message })
      } else {
        toast.error(errorText(e))
      }
    } finally {
      for (const id of [...items.map((item) => item.id), ...secrets.map((secret) => secret.id)]) {
        out.current.delete(id)
      }
      onSent(sent)
      setSending(out.current.size > 0)
      refreshRequests()
    }
  }
  const send = async (items: QuestionAnswerItem[], secrets: readonly SecretEntry[] = []): Promise<void> => {
    const fresh = items.filter((item) => !out.current.has(item.id))
    const freshSecrets = secrets.filter((secret) => !out.current.has(secret.id))
    if (fresh.length + freshSecrets.length === 0) {
      return queue.current
    }
    for (const id of [...fresh.map((item) => item.id), ...freshSecrets.map((secret) => secret.id)]) {
      out.current.add(id)
    }
    queue.current = queue.current.then(async () => sendNow(fresh, freshSecrets))
    return queue.current
  }
  /** Drops a secret's refusal once the user changes what it refused. */
  const forget = (id: string) => {
    setRefused((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)))
  }
  return { send, sending, summary, refused, forget }
}
