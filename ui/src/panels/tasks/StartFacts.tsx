import type { TaskSetup } from '@seti/shared'

/** What the start held back, such as access beyond its starter's, one note per line. */
export function HeldBack({ setup }: { setup: TaskSetup }) {
  return (
    <ul aria-label="Held back" className="flex min-w-0 flex-col">
      {setup.withheld.map((note) => (
        <li key={note} className="break-words">
          {note}
        </li>
      ))}
    </ul>
  )
}

/** The planner did not answer, so the agent started with the defaults. */
export function PlannerFallback({ setup }: { setup: TaskSetup }) {
  return (
    <span aria-label="Planner" className="break-words">
      Started with the defaults
      {setup.fallback_reason === null ? '' : `: ${setup.fallback_reason}`}
    </span>
  )
}
