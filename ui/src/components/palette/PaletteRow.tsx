import { Hint } from '@/components/Hint'
import { useCalmLayout } from '@/components/theme/layout'
import { CommandItem, CommandShortcut } from '@/components/ui/command'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'
import { ArchivedPill, StatusPill } from '@/panels/tasks/StatusPill'
import { AgentTick } from '@/panels/tasks/calm/AgentTick'
import type { RankedEntry } from './rank'

function Highlighted({ text, positions }: { text: string; positions: readonly number[] }) {
  if (positions.length === 0) {
    return <>{text}</>
  }
  const marked = new Set(positions)
  const runs: { text: string; hit: boolean }[] = []
  for (let index = 0; index < text.length; index += 1) {
    const hit = marked.has(index)
    const last = runs.at(-1)
    if (last?.hit === hit) {
      last.text += text.charAt(index)
    } else {
      runs.push({ text: text.charAt(index), hit })
    }
  }
  return (
    <>
      {runs.map((run, index) =>
        run.hit ? (
          <mark key={index} className="bg-transparent font-semibold text-primary">
            {run.text}
          </mark>
        ) : (
          run.text
        ),
      )}
    </>
  )
}

/** One palette row: icon, title over a second line, then a status pill or shortcut hint. */
export function PaletteRow({ item, onPick }: { item: RankedEntry; onPick: () => void }) {
  const { entry } = item
  const Icon = entry.icon
  const [calm] = useCalmLayout()
  const color = entry.color ?? null
  return (
    <CommandItem
      value={entry.id}
      onSelect={onPick}
      {...(calm ? {} : agentColorAttr(color))}
      className={cn(calm ? 'relative' : 'agent-stripe')}
    >
      {calm && <AgentTick color={color} className="left-0.5" />}
      <Icon className="text-muted-foreground group-data-[selected=true]/command-item:text-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">
          <Highlighted text={entry.title} positions={item.title} />
        </span>
        {entry.detail !== undefined && entry.detail !== '' && (
          <Hint slow text={entry.detailTitle}>
            <span className="truncate text-2xs text-muted-foreground">
              <Highlighted text={entry.detail} positions={item.detail} />
            </span>
          </Hint>
        )}
      </span>
      {entry.status === 'archived' && <ArchivedPill />}
      {entry.status !== undefined && entry.status !== 'archived' && <StatusPill status={entry.status} />}
      {entry.shortcut !== undefined && (
        <CommandShortcut className="pointer-coarse:hidden">{entry.shortcut}</CommandShortcut>
      )}
    </CommandItem>
  )
}
