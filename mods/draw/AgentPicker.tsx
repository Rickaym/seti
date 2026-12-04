import type { UiModApi } from '@seti/mod-api'
import { useSyncExternalStore } from 'react'
import type { PickerState } from './picker-state.js'

interface PickerProps {
  api: UiModApi
  state: PickerState
  onPick: (agent: string) => void
}

/** Asks which agent's folder a new drawing goes in, newest activity first. */
export function AgentPicker({ api, state, onPick }: PickerProps) {
  const open = useSyncExternalStore(state.subscribe, state.isOpen)
  const agents = api.agents.useList().toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
  const { Dialog, Command } = api.kit
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        state.set(next)
      }}
      title="New drawing"
    >
      <p className="text-sm text-muted-foreground">A drawing goes under docs/ in an agent's folder. Which agent?</p>
      <Command.Root label="Agents" loop className="rounded-md border border-border">
        <Command.Input placeholder="Find an agent" aria-label="Find an agent" />
        <Command.List className="max-h-72">
          <Command.Empty>No agent matches.</Command.Empty>
          {agents.map((task) => (
            <Command.Item
              key={task.id}
              value={`${task.title} ${task.id}`}
              onSelect={() => {
                state.set(false)
                onPick(task.id)
              }}
            >
              <span className="min-w-0 flex-1 truncate">{task.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{api.agents.placeLabel(task)}</span>
            </Command.Item>
          ))}
        </Command.List>
      </Command.Root>
    </Dialog>
  )
}
