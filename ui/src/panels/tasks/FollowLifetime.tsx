import { FOLLOW_LIFETIMES, type FollowLifetime, type ListedThread } from '@seti/shared'
import { ChevronDown } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { fullTime, untilLabel } from '@/lib/time'
import { LIFETIMES } from '@/panels/tasks/lifetimes'

const isLifetime = (value: string): value is FollowLifetime => (FOLLOW_LIFETIMES as readonly string[]).includes(value)

/** Day, Week or Kept as one small segmented control, each with its consequence in a tooltip. */
export function LifetimeChoice({
  value,
  label,
  onChange,
}: {
  value: FollowLifetime
  label: string
  onChange: (lifetime: FollowLifetime) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-fit rounded-md border p-0.5">
      {FOLLOW_LIFETIMES.map((lifetime) => {
        const { label: word, icon: Icon, hint } = LIFETIMES[lifetime]
        const on = lifetime === value
        return (
          <Hint key={lifetime} text={hint}>
            <Button
              role="radio"
              aria-checked={on}
              size="xs"
              variant={on ? 'secondary' : 'ghost'}
              className="pointer-coarse:min-h-11"
              onClick={() => {
                if (!on) {
                  onChange(lifetime)
                }
              }}
            >
              <Icon />
              {word}
            </Button>
          </Hint>
        )
      })}
    </div>
  )
}

/** "ends in 21 h" or "kept", opening a menu that changes how long this follow lasts. */
export function RowLifetime({
  thread,
  where,
  now,
  onChange,
}: {
  thread: ListedThread
  where: string
  now: number
  onChange: (lifetime: FollowLifetime) => void
}) {
  const ends = thread.ends_at === null ? 'kept' : `ends in ${untilLabel(thread.ends_at, now)}`
  const when =
    thread.ends_at === null
      ? 'Kept until you stop it'
      : `Ends ${fullTime(thread.ends_at)} unless a new message renews it`
  return (
    <DropdownMenu>
      <Hint text={`${when}. Change how long it lasts`}>
        <DropdownMenuTrigger
          aria-label={`How long ${where} stays followed`}
          className="relative inline-flex items-center gap-0.5 tabular-nums hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
        >
          {thread.ends_at === null ? ends : <time dateTime={thread.ends_at}>{ends}</time>}
          <ChevronDown className="size-3" aria-hidden />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" collisionPadding={16} className="w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup
          value={thread.lifetime}
          onValueChange={(value) => {
            if (isLifetime(value) && value !== thread.lifetime) {
              onChange(value)
            }
          }}
        >
          {FOLLOW_LIFETIMES.map((lifetime) => {
            const { label, icon: Icon, hint } = LIFETIMES[lifetime]
            return (
              <DropdownMenuRadioItem key={lifetime} value={lifetime} className="pointer-coarse:min-h-11">
                <Icon />
                <span className="grid">
                  {label}
                  <span className="text-xs whitespace-normal text-muted-foreground">{hint}</span>
                </span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
