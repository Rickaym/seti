import { plainLine, type RequestPlain } from '@seti/shared'
import { cn } from '@/lib/utils'

/** A command in Seti's plain words: a line per write, then the facts about its PR. */
export function PlainWords({ plain, className }: { plain: RequestPlain; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      {plain.actions.map((action) => (
        <p key={action.text} className="font-medium break-words text-foreground">
          {plainLine(action)}
        </p>
      ))}
      {plain.note !== null && (
        <p className={cn('text-xs', plain.warn ? 'text-warning-text' : 'text-muted-foreground')}>{plain.note}</p>
      )}
    </div>
  )
}
