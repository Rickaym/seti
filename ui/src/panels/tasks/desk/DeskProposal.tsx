import type { RequestedChange } from '@seti/shared'
import { CALM_CODE } from '@/panels/tasks/calm-classes'

/** A desk an agent proposes for itself: its actions with their fields, the intro and the brief. */
export function DeskProposal({ change }: { change: Extract<RequestedChange, { kind: 'desk' }> }) {
  const { desk } = change
  const labels = new Map(desk.fields.map((field) => [field.id, field.label]))
  return (
    <div className="flex flex-col gap-1.5 text-ui">
      <ul aria-label="Proposed actions" className={CALM_CODE}>
        {desk.actions.map((action) => (
          <li key={action.id}>
            {action.label}
            <span className="text-muted-foreground">
              {action.fields.length === 0
                ? ': one tap'
                : `: ${action.fields.map((id) => labels.get(id) ?? id).join(', ')}`}
            </span>
          </li>
        ))}
      </ul>
      {desk.intro !== '' && <p className="text-muted-foreground text-meta">Intro: {desk.intro}</p>}
      <p className="text-muted-foreground text-meta">Brief, which the agent reads as the desk's instructions:</p>
      <p data-testid="desk-proposal-brief" className={`max-h-48 overflow-auto whitespace-pre-wrap ${CALM_CODE}`}>
        {desk.brief === '' ? 'No brief' : desk.brief}
      </p>
    </div>
  )
}
