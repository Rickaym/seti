import type { PlainScriptStep } from '@seti/shared'
import { PenLine } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A shell line as its steps, one per row in order, each as written; named writes marked. */
export function ScriptSteps({ steps }: { steps: readonly PlainScriptStep[] }) {
  return (
    <ol aria-label="Steps" className="flex flex-col gap-px bg-muted px-1.5 py-1 font-mono text-meta">
      {steps.map((step, at) => (
        <li
          key={`${String(at)}:${step.text}`}
          className={cn(
            'flex gap-1.5 break-all whitespace-pre-wrap',
            step.write ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {step.write ? (
            <PenLine aria-label="Write" className="mt-px size-3.5 shrink-0 text-warning-text" />
          ) : (
            <span aria-hidden className="w-3 shrink-0" />
          )}
          <span className={cn(step.write && 'font-medium')}>{step.text}</span>
        </li>
      ))}
    </ol>
  )
}
