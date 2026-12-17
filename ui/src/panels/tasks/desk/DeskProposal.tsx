import type { AgentDesk, DeskField, RequestedChange } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { CALM_CODE } from '@/panels/tasks/calm-classes'
import { KIND_LABELS } from './desk-draft'

/** A field as the card lists it: its kind, and a choice's options or a text's length. */
function fieldDetail(field: DeskField): string {
  const kind = KIND_LABELS[field.kind]
  if (field.options !== undefined) {
    return `${kind}${field.multiple === true ? ', several' : ''}: ${field.options.join(', ')}`
  }
  return field.max_length === undefined ? kind : `${kind}, up to ${String(field.max_length)} characters`
}

/**
 * A desk an agent proposes for itself, as people would read it: each action with its hint and
 * fields, each field with its kind and options, the intro and the brief.
 */
/** Whether the agent's desk is on now, so the card can say Allow makes this brief live. */
function useDeskOn(taskId: string): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    let live = true
    apiGet<AgentDesk>(`/tasks/${taskId}/desk`)
      .then((read) => {
        if (live) {
          setOn(read.enabled)
        }
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [taskId])
  return on
}

export function DeskProposal({
  taskId,
  change,
}: {
  taskId: string
  change: Extract<RequestedChange, { kind: 'desk' }>
}) {
  const { desk } = change
  const on = useDeskOn(taskId)
  const labels = new Map(desk.fields.map((field) => [field.id, field.label]))
  return (
    <div className="flex flex-col gap-1.5 text-ui">
      {on && (
        <p data-testid="desk-proposal-live" className="text-meta text-foreground">
          This agent's desk is on: allowing makes this brief live from its next turn
        </p>
      )}
      <ul aria-label="Proposed actions" className={CALM_CODE}>
        {desk.actions.map((action) => (
          <li key={action.id}>
            {action.label}
            <span className="text-muted-foreground">
              {action.fields.length === 0
                ? ': one tap'
                : `: ${action.fields.map((id) => labels.get(id) ?? id).join(', ')}`}
            </span>
            {action.hint !== '' && <span className="block text-meta text-muted-foreground">Hint: {action.hint}</span>}
          </li>
        ))}
      </ul>
      {desk.fields.length > 0 && (
        <ul aria-label="Proposed fields" className={CALM_CODE}>
          {desk.fields.map((field) => (
            <li key={field.id}>
              {field.label}
              <span className="text-muted-foreground">
                {` (${fieldDetail(field)}${field.required ? '' : ', optional'})`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {desk.intro !== '' && <p className="text-muted-foreground text-meta">Intro: {desk.intro}</p>}
      <p className="text-muted-foreground text-meta">Brief, which the agent reads as the desk's instructions:</p>
      <p data-testid="desk-proposal-brief" className={`max-h-48 overflow-auto whitespace-pre-wrap ${CALM_CODE}`}>
        {desk.brief === '' ? 'No brief' : desk.brief}
      </p>
    </div>
  )
}
