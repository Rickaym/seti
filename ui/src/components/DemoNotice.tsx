import { FlaskConical } from 'lucide-react'
import { demoResetsAt } from '@/lib/demo'

const resetTime = (at: Date) => at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** The demo's badge and what it means; renders nothing outside the demo. */
export function DemoNotice() {
  const resetsAt = demoResetsAt()
  if (resetsAt === null) {
    return null
  }
  return (
    <div
      role="note"
      aria-label="Demo"
      className="flex shrink-0 items-center border-b border-border px-4 py-1 text-muted-foreground min-h-9 gap-2.5 bg-accent text-ui"
    >
      <span className="inline-flex shrink-0 items-center rounded-sm gap-2 bg-transparent p-0 font-medium text-foreground">
        <FlaskConical className="size-3.5" aria-hidden />
        Demo
      </span>
      <span className="min-w-0">
        Nothing here is real: the agents are scripted, the repos and PRs are made up, and everything resets at{' '}
        {resetTime(resetsAt)}.
      </span>
    </div>
  )
}
