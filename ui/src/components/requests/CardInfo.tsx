import type { ReactNode } from 'react'
import { InfoTip } from '@/components/InfoTip'

/** One routine line of a card's info. */
export interface InfoLine {
  key: string
  text: ReactNode
}

/** A rule as a card names it, in the code look. */
export function RuleChip({ rule }: { rule: string }) {
  return <span className="font-mono break-all rounded-chip border border-border bg-code px-1.5 py-0.5">{rule}</span>
}

/**
 * A request card's routine detail, why Seti asks and how the card works, behind one info icon
 * whose description carries the same lines; nothing when there is none.
 */
export function CardInfo({ lines, className = '' }: { lines: readonly InfoLine[]; className?: string }) {
  if (lines.length === 0) {
    return null
  }
  return (
    <InfoTip
      label="About this request"
      describes
      className={className}
      text={
        <ul data-testid="card-info" className="flex flex-col gap-1.5">
          {lines.map((line) => (
            <li key={line.key} className="break-words">
              {line.text}
            </li>
          ))}
        </ul>
      }
    />
  )
}
