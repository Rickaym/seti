import type { ModKit } from '@seti/mod-api'
import { Copy, Download, Ellipsis, FileInput, Pencil, Plus, Trash2, type LucideIcon } from 'lucide-react'
import type { RunbookEntry } from './runbook-entries.js'
import { useFocusOnShow } from './runbook-focus.js'

/** What a row's buttons and the bar above the list do. */
export interface ListActions {
  pick: (entry: RunbookEntry) => void
  copy: (entry: RunbookEntry) => void
  edit: (entry: RunbookEntry) => void
  remove: (entry: RunbookEntry) => void
  create: () => void
  importPad: () => void
  exportText: () => void
}

interface ListProps {
  kit: ModKit
  entries: readonly RunbookEntry[] | null
  ranked: readonly RunbookEntry[]
  query: string
  onQuery: (query: string) => void
  target: string | null
  actions: ListActions
}

function RowButton({
  kit,
  icon: Icon,
  label,
  onClick,
}: {
  kit: ModKit
  icon: LucideIcon
  label: string
  onClick: () => void
}) {
  return (
    <kit.Hint text={label}>
      <kit.Button
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        className="pointer-coarse:size-9"
        onClick={(e) => {
          e.stopPropagation()
          onClick()
        }}
        onPointerDown={(e) => {
          e.stopPropagation()
        }}
      >
        <Icon />
      </kit.Button>
    </kit.Hint>
  )
}

/** The command, or the hidden one under its mask while a secret entry is not picked. */
function CommandText({ entry, className }: { entry: RunbookEntry; className: string }) {
  const masked = entry.secret ? entry.masked : null
  if (masked === null) {
    return <code className={`block ${className}`}>{entry.command}</code>
  }
  return (
    <>
      <code className={`block group-data-[selected=true]:hidden ${className}`}>{masked}</code>
      <code className={`hidden group-data-[selected=true]:block ${className}`}>{entry.command}</code>
    </>
  )
}

function Tags({ tags }: { tags: readonly string[] }) {
  return tags.map((tag) => (
    <span
      key={tag}
      className="shrink-0 rounded-sm bg-muted px-1 text-2xs text-muted-foreground calm:rounded-md calm:border calm:border-border calm:bg-transparent calm:px-1.5"
    >
      {tag}
    </span>
  ))
}

/** One entry: its title and tags over the command, or the command alone when it has no title. */
function Row({ kit, entry, actions }: { kit: ModKit; entry: RunbookEntry; actions: ListActions }) {
  const titled = entry.title !== ''
  return (
    <kit.Command.Item
      value={entry.id}
      onSelect={() => {
        actions.pick(entry)
      }}
      className="group flex items-center gap-2 py-1.5 calm:rounded-lg calm:px-2.5 calm:py-2"
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          {titled ? (
            <span className="truncate text-sm calm:font-medium">{entry.title}</span>
          ) : (
            <CommandText entry={entry} className="min-w-0 truncate font-mono text-xs" />
          )}
          <Tags tags={entry.tags} />
        </div>
        {titled && <CommandText entry={entry} className="truncate font-mono text-xs text-muted-foreground" />}
      </div>
      <div className="hidden shrink-0 items-center group-focus-within:flex group-hover:flex group-data-[selected=true]:flex pointer-coarse:flex">
        <RowButton
          kit={kit}
          icon={Copy}
          label="Copy"
          onClick={() => {
            actions.copy(entry)
          }}
        />
        <RowButton
          kit={kit}
          icon={Pencil}
          label="Edit"
          onClick={() => {
            actions.edit(entry)
          }}
        />
        <RowButton
          kit={kit}
          icon={Trash2}
          label="Delete"
          onClick={() => {
            actions.remove(entry)
          }}
        />
      </div>
    </kit.Command.Item>
  )
}

function MoreMenu({ kit, actions }: { kit: ModKit; actions: ListActions }) {
  const { DropdownMenu } = kit
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <kit.Button variant="ghost" size="icon-sm" aria-label="More runbook actions">
          <Ellipsis />
        </kit.Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item onSelect={actions.importPad}>
          <FileInput />
          Import pad
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={actions.exportText}>
          <Download />
          Export
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}

const emptyLine = (entries: readonly RunbookEntry[] | null) => {
  if (entries === null) {
    return 'Loading...'
  }
  return entries.length === 0 ? 'No commands yet. New adds one, or import the ones in your pad.' : 'No command matches.'
}

/** The search field over the entries, best match first; Enter pastes the picked one. */
export function RunbookList({ kit, entries, ranked, query, onQuery, target, actions }: ListProps) {
  const search = useFocusOnShow<HTMLInputElement>()
  return (
    <kit.Command.Root shouldFilter={false} loop label="Runbook" className="flex min-h-0 flex-1 flex-col bg-transparent">
      <div className="flex items-center gap-1 border-b border-border pr-1 [&_[data-slot=command-input-wrapper]]:border-b-0">
        <div className="min-w-0 flex-1">
          <kit.Command.Input ref={search} value={query} onValueChange={onQuery} placeholder="Search commands" />
        </div>
        <kit.Hint text="Add a command (a block of several lines can become one entry each)">
          <kit.Button variant="ghost" size="sm" onClick={actions.create}>
            <Plus />
            New
          </kit.Button>
        </kit.Hint>
        <MoreMenu kit={kit} actions={actions} />
      </div>
      <kit.Command.List className="max-h-[min(26rem,55vh)] min-h-0 max-md:max-h-none max-md:flex-1">
        <kit.Command.Empty>{emptyLine(entries)}</kit.Command.Empty>
        {ranked.map((entry) => (
          <Row key={entry.id} kit={kit} entry={entry} actions={actions} />
        ))}
      </kit.Command.List>
      <div className="flex shrink-0 items-center gap-3 border-t border-border px-3 py-1.5 text-2xs text-muted-foreground max-md:hidden">
        <span>
          <kbd className="font-mono">Enter</kbd> {target === null ? 'copy (no terminal open)' : 'paste, nothing runs'}
        </span>
        <span>
          <kbd className="font-mono">Up/Down</kbd> move
        </span>
        <span className="ml-auto">
          <kbd className="font-mono">Esc</kbd> close
        </span>
      </div>
    </kit.Command.Root>
  )
}
