import { PERMISSION_BEHAVIORS, RULE_STALE_DAYS, type PermissionBehavior } from '@seti/shared'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { BEHAVIOR_TITLE } from '@/lib/words'
import type { RuleUsage } from './rule-usage'

const BEHAVIOR_MARK: Record<PermissionBehavior, string> = {
  allow: 'bg-success calm:bg-foreground',
  ask: 'bg-warning calm:bg-muted-foreground',
  deny: 'bg-muted-foreground',
  review: 'bg-primary calm:bg-muted-foreground',
}

const STALE_TIP = `No call matched this rule in ${String(RULE_STALE_DAYS)} days; remove it if you no longer need it`

/** One rule in a list: what it does, the rule, a note such as its file, and a way to remove it. */
export interface RuleEntry {
  key: string
  behavior: PermissionBehavior
  rule: string
  note?: string
  /** How often the rule matched, for the user's own rules. */
  usage?: RuleUsage
  onRemove?: () => void
}

/** How often the rule matched, quiet, with a muted Stale mark once it has gone unused. */
function Usage({ usage }: { usage: RuleUsage }) {
  return (
    <span className="flex items-center gap-1.5 text-2xs text-muted-foreground" data-rule-usage>
      {usage.text}
      {usage.stale && (
        <Hint text={STALE_TIP}>
          <Badge variant="outline" className="text-muted-foreground">
            Stale
          </Badge>
        </Hint>
      )}
    </span>
  )
}

/** A rule on one line; a long one, such as a shell command, unfolds on a press. */
function RuleRow({ entry }: { entry: RuleEntry }) {
  const [open, setOpen] = useState(false)
  const { behavior, rule, note, usage, onRemove } = entry
  return (
    <li className="flex min-h-7 items-center gap-2 border-b border-border px-3 last:border-b-0 pointer-coarse:min-h-11">
      <div className="min-w-0 flex-1 py-1 pointer-coarse:py-0">
        <Hint text={open ? undefined : rule}>
          <button
            type="button"
            aria-expanded={open}
            className={cn(
              'focus-ring block w-full text-left pointer-coarse:min-h-11 pointer-coarse:content-center',
              usage?.stale === true && 'text-muted-foreground',
            )}
            onClick={() => {
              setOpen(!open)
            }}
          >
            <code className={cn('block font-mono text-2xs', open ? 'break-all whitespace-pre-wrap' : 'truncate')}>
              {rule}
            </code>
          </button>
        </Hint>
        {usage !== undefined && <Usage usage={usage} />}
      </div>
      {note !== undefined && (
        <Hint text={note}>
          <span className="max-w-[40%] shrink-0 truncate text-2xs text-muted-foreground">{note}</span>
        </Hint>
      )}
      {onRemove !== undefined && (
        <Hint text="Remove">
          <Button size="icon-xs" variant="ghost" aria-label={`Remove ${behavior} rule ${rule}`} onClick={onRemove}>
            <Trash2 />
          </Button>
        </Hint>
      )}
    </li>
  )
}

/** Rules grouped as allow, ask, deny and review, each group under a header with its count. */
export function RuleGroups({ entries, label }: { entries: readonly RuleEntry[]; label: string }) {
  return (
    <div aria-label={label} role="group">
      {PERMISSION_BEHAVIORS.map((behavior) => {
        const group = entries.filter((entry) => entry.behavior === behavior)
        if (group.length === 0) {
          return null
        }
        const title = BEHAVIOR_TITLE[behavior]
        return (
          <section key={behavior} aria-label={title} className="border-b border-border last:border-b-0">
            <h4 className="flex h-6 items-center gap-1.5 border-b border-border bg-muted/40 px-3 text-2xs font-semibold text-muted-foreground">
              <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', BEHAVIOR_MARK[behavior])} />
              {title}
              <span className="font-normal tabular-nums">{group.length}</span>
            </h4>
            <ul aria-label={`${title} rules`}>
              {group.map((entry) => (
                <RuleRow key={entry.key} entry={entry} />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
