import type { UiModApi } from '@seti/mod-api'

interface PickerProps {
  api: UiModApi
  title: string
  prompt: string
  onPick: (agent: { id: string; title: string }) => void
  onClose: () => void
}

/** Asks which agent, newest activity first; only when no agent is on screen. */
export function AgentPicker({ api, title, prompt, onPick, onClose }: PickerProps) {
  const agents = api.agents.useList().toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
  const { Dialog, Command } = api.kit
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          onClose()
        }
      }}
      title={title}
    >
      <p className="text-sm text-muted-foreground">{prompt}</p>
      <Command.Root label="Agents" loop className="rounded-md border border-border">
        <Command.Input placeholder="Find an agent" aria-label="Find an agent" />
        <Command.List className="max-h-72">
          <Command.Empty>No agent matches.</Command.Empty>
          {agents.map((task) => (
            <Command.Item
              key={task.id}
              value={`${task.title} ${task.id}`}
              onSelect={() => {
                onPick({ id: task.id, title: task.title })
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
