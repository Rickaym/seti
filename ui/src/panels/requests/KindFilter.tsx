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
  'pointer-coarse:h-11 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary',
  'calm:h-7 calm:rounded-lg calm:border-transparent calm:bg-transparent calm:px-2.5 calm:text-muted-foreground calm:shadow-none calm:hover:text-foreground calm:dark:border-transparent calm:dark:bg-transparent calm:pointer-coarse:h-10 calm:[&>svg]:hidden',
  'calm:aria-pressed:border-transparent calm:aria-pressed:bg-accent calm:aria-pressed:text-foreground calm:dark:aria-pressed:bg-accent',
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
      className="flex flex-wrap gap-1.5 calm:max-w-full calm:flex-nowrap calm:gap-0.5 calm:overflow-x-auto calm:rounded-[10px] calm:bg-secondary calm:p-0.5"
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
