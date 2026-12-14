import { REACH_GROUPS, type AgentReach, type ReachGroup, type ReachItem, type ReachState } from '@seti/shared'
import { Blocks, Bot, Container, FolderOpen, Globe, KeyRound, type LucideIcon } from 'lucide-react'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { MovingGroup } from './MovingGroup'
import { Group, Lever, type LeverActions } from './ReachLever'

const GROUPS: Readonly<Record<ReachGroup, { label: string; icon: LucideIcon }>> = {
  network: { label: 'Network', icon: Globe },
  keys: { label: 'Keys', icon: KeyRound },
  tools: { label: 'Tools', icon: Blocks },
  files: { label: 'Files', icon: FolderOpen },
  seti: { label: 'Seti', icon: Bot },
  docker: { label: 'Docker', icon: Container },
}

/** Each state as a row and a summary name it; off and this machine's own read muted, never red. */
const STATE_WORDS: Readonly<Record<ReachState, string>> = {
  on: 'on',
  limited: 'not working',
  host: "this machine's",
  off: 'off',
}

const STATE_BADGE: Readonly<Record<ReachState, BadgeVariant>> = {
  on: 'outline',
  limited: 'warning',
  host: 'muted',
  off: 'muted',
}

/** Counted use, where Seti counts the item: calls and the last day in the window. */
function Used({ item }: { item: ReachItem }) {
  if (item.used === null) {
    return null
  }
  const { requests, last_day: day } = item.used
  return (
    <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
      {`${String(requests)} ${requests === 1 ? 'use' : 'uses'}, last ${day}`}
    </span>
  )
}

function ReachRow({ item, reach, act }: { item: ReachItem; reach: AgentReach; act: LeverActions }) {
  const plain = item.state === 'on'
  return (
    <li data-state={item.state} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('truncate font-medium', !plain && 'text-muted-foreground')}>{item.name}</span>
          <Badge variant={STATE_BADGE[item.state]}>{STATE_WORDS[item.state]}</Badge>
        </div>
        {item.detail !== null && <div className="truncate text-meta text-muted-foreground">{item.detail}</div>}
        {item.why !== null && <p className="text-meta text-muted-foreground">{item.why.text}</p>}
      </div>
      <Used item={item} />
      {!plain && <Lever lever={item.lever} state={item.state} reach={reach} act={act} />}
    </li>
  )
}

/** A group's one-line summary: how many items are in each state. */
function summary(items: readonly ReachItem[]): string {
  const counts = (Object.keys(STATE_WORDS) as ReachState[]).flatMap((state) => {
    const n = items.filter((item) => item.state === state).length
    return n === 0 ? [] : [`${String(n)} ${STATE_WORDS[state]}`]
  })
  return counts.join(', ')
}

/**
 * The agent's reach in six groups, each closed to its summary: every item with its state, and
 * for each one not plainly on Seti's reason and the one lever that changes it.
 */
export function ReachGroups({ reach, act }: { reach: AgentReach; act: LeverActions }) {
  return (
    <section aria-label="Reach" className="min-w-0 rounded-lg border border-input text-xs">
      {reach.moving !== null && <MovingGroup moving={reach.moving} reach={reach} act={act} />}
      {REACH_GROUPS.map((group) => {
        const items = reach.items.filter((item) => item.group === group)
        return items.length === 0 ? null : (
          <Group key={group} {...GROUPS[group]} counts={summary(items)} list={`${GROUPS[group].label} items`}>
            {items.map((item) => (
              <ReachRow key={item.key} item={item} reach={reach} act={act} />
            ))}
          </Group>
        )
      })}
    </section>
  )
}
