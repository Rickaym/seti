import type { RequestKind } from '@seti/shared'
import { Hand, Inbox, KeyRound, Lightbulb, ListChecks, MessageCircleQuestion, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { KIND_LABEL, kindsWaiting, type KindFilter } from '@/panels/requests/groups'

const KINDS: Record<RequestKind, { label: string; icon: LucideIcon; hint: string }> = {
  questions: { label: KIND_LABEL.questions, icon: MessageCircleQuestion, hint: 'Questions agents asked you' },
  access: { label: KIND_LABEL.access, icon: KeyRound, hint: 'Hosts, connections and MCP servers agents asked for' },
  plans: { label: KIND_LABEL.plans, icon: ListChecks, hint: 'Plans agents wait on you to approve' },
  tools: { label: KIND_LABEL.tools, icon: Hand, hint: 'Tool calls no rule allows, waiting on you' },
  notes: { label: KIND_LABEL.notes, icon: Lightbulb, hint: 'Knowledge notes waiting for your approval' },
}

const CHIP = cn(
  '',
  'h-7 rounded-lg border-transparent bg-transparent px-2.5 text-muted-foreground shadow-none hover:text-foreground dark:border-transparent dark:bg-transparent pointer-coarse:h-10 [&>svg]:hidden',
  'aria-pressed:border-transparent aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-pressed:bg-accent',
)

interface ChipProps {
  value: KindFilter
  label: string
  icon: LucideIcon
  count: number
  hint: string
  pressed: boolean
  onPick: (value: KindFilter) => void
}

function Chip({ value, label, icon: Icon, count, hint, pressed, onPick }: ChipProps) {
  return (
    <Hint text={hint}>
      <Button
        size="sm"
        variant="outline"
        aria-pressed={pressed}
        className={CHIP}
        onClick={() => {
          onPick(value)
        }}
      >
        <Icon />
        {label}
        <span className="text-muted-foreground tabular-nums">{count}</span>
      </Button>
    </Hint>
  )
}

interface KindFilterProps {
  counts: Record<RequestKind, number>
  value: KindFilter
  onChange: (value: KindFilter) => void
}

/** All, or one kind of request, each with how many wait; it shows only once two kinds wait. */
export function KindFilterBar({ counts, value, onChange }: KindFilterProps) {
  const kinds = kindsWaiting(counts)
  if (kinds.length < 2) {
    return null
  }
  const total = kinds.reduce((sum, kind) => sum + counts[kind], 0)
  return (
    <div
      role="group"
      aria-label="Kinds"
      className="flex max-w-full flex-nowrap gap-0.5 overflow-x-auto rounded-[10px] bg-secondary p-0.5"
    >
      <Chip
        value="all"
        label="All"
        icon={Inbox}
        count={total}
        hint="Every kind of request"
        pressed={value === 'all'}
        onPick={onChange}
      />
      {kinds.map((kind) => (
        <Chip
          key={kind}
          value={kind}
          {...KINDS[kind]}
          count={counts[kind]}
          pressed={value === kind}
          onPick={onChange}
        />
      ))}
    </div>
  )
}
