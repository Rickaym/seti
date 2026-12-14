import type { AgentMoving, AgentReach, MovingItem } from '@seti/shared'
import { Shield } from 'lucide-react'
import { Group, Lever, type LeverActions } from './ReachLever'

const counted = (n: number) => `${String(n)} ${n === 1 ? 'use' : 'uses'}`

/** How often the agent used it and when last, where its calls or proxy counted it. */
function Uses({ item }: { item: MovingItem }) {
  if (item.last_day === null) {
    return null
  }
  return (
    <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
      {`${counted(item.count)}, last ${item.last_day}`}
    </span>
  )
}

function MovingRow({ item, reach, act }: { item: MovingItem; reach: AgentReach; act: LeverActions }) {
  return (
    <li data-kind={item.kind} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
      <div className="min-w-0 flex-1 basis-48">
        <span className="block truncate font-medium">{item.name}</span>
        <p className="text-meta text-muted-foreground">{item.why}</p>
        <p className="text-meta">{`Fix: ${item.fix}`}</p>
      </div>
      <Uses item={item} />
      <Lever lever={item.lever} state="off" reach={reach} act={act} />
    </li>
  )
}

const summary = (moving: AgentMoving) =>
  moving.items.length === 0
    ? 'nothing would change in the sandbox'
    : `${String(moving.items.length)} would change in the sandbox`

/**
 * For an agent outside the sandbox: what it used in its last 30 days that the sandbox refuses or
 * changes, each with its plain fix and that fix's lever. It reads only; nothing moves the agent.
 */
export function MovingGroup({ moving, reach, act }: { moving: AgentMoving; reach: AgentReach; act: LeverActions }) {
  return (
    <Group label="Moving" icon={Shield} counts={summary(moving)} list="Would change in the sandbox">
      <li className="px-2.5 py-1.5 text-meta text-muted-foreground">
        {moving.complete
          ? `From its tool calls and settings since ${moving.since}.`
          : `Still reading its history since ${moving.since}; open again for the rest.`}
      </li>
      {moving.items.length === 0 ? (
        <li className="px-2.5 py-1.5 text-meta text-muted-foreground">
          Nothing it used would stop working in the sandbox.
        </li>
      ) : (
        moving.items.map((item) => <MovingRow key={item.key} item={item} reach={reach} act={act} />)
      )}
    </Group>
  )
}
