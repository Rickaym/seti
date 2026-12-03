import { tokensText, type ContextBudget } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'

const SHOWN = 3

/** The largest parts of the agent's request, under a turn its model's window refused. */
export function ContextParts({ taskId }: { taskId: string }) {
  const [budget, setBudget] = useState<ContextBudget | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    apiGet<ContextBudget>(`/tasks/${taskId}/context`, controller.signal).then(setBudget, () => undefined)
    return () => {
      controller.abort()
    }
  }, [taskId])
  if (budget === null || budget.parts.length === 0) {
    return null
  }
  const parts = budget.parts.slice(0, SHOWN).map((part) => `${part.label} about ${tokensText(part.tokens)}`)
  return (
    <div className="flex flex-col gap-1 text-muted-foreground" data-testid="context-parts">
      <p>Largest parts: {parts.join(', ')}.</p>
      {budget.note !== null && <p>{budget.note}</p>}
    </div>
  )
}
