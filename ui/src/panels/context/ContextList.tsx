import {
  EXAMPLE_ROLES,
  type ContextFile,
  type ContextPack,
  type ExampleRole,
  type ExampleRoleId,
  type RevisionObjectType,
} from '@seti/shared'
import { FileText, Lightbulb, Package, Plus, UserRound, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { AgentChangedMark } from '@/components/AgentChangedMark'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { Button } from '@/components/ui/button'
import { useKnowledgeWaiting } from '@/hooks/useKnowledgeWaiting'
import { SECTION_LABEL } from '@/lib/section-label'
import { cn } from '@/lib/utils'
import { ExampleRoleButtons, ExampleRolesMenu } from '@/panels/context/ExampleRoles'
import { knowledgeSelection, NEW_PACK, NEW_ROLE, packSelection } from '@/panels/context/selection'

/** A row of the list: a rounded row with its icon. */
const ROW = cn(
  'w-full border-border py-2 text-left',
  'flex items-center gap-2.5 rounded-[10px] border-b-0 px-2.5 hover:bg-accent/60',
)

/** The row's icon. */
const ROW_ICON = 'size-4 shrink-0 text-muted-foreground block'

function SectionHeader({ title, count, action }: { title: string; count?: number; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-border h-auto border-b-0 px-2.5 pt-3.5 pb-1">
      <span className={SECTION_LABEL}>
        {title}
        {count !== undefined && (
          <span className="ml-2 font-normal text-muted-foreground tabular-nums inline">{count}</span>
        )}
      </span>
      {action}
    </div>
  )
}

function Item({
  selected,
  onSelect,
  icon: Icon,
  title,
  detail,
  muted = false,
  agentChanged,
}: {
  selected: boolean
  onSelect: () => void
  icon: LucideIcon
  title: string
  detail: string
  muted?: boolean
  agentChanged: boolean
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'page' : undefined}
      className={cn(ROW, selected && 'bg-accent hover:bg-accent')}
    >
      <Icon aria-hidden className={ROW_ICON} />
      <span className="block min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn('min-w-0 truncate text-sm font-medium', muted && 'text-muted-foreground')}>{title}</span>
          {agentChanged && <AgentChangedMark />}
        </span>
        <MarkdownLine text={detail} className="block truncate text-muted-foreground mt-0 text-meta" />
      </span>
    </button>
  )
}

function packDetail(pack: ContextPack): string {
  const about = pack.description === '' ? `${pack.body.length.toLocaleString()} chars` : pack.description
  const tags = [pack.builtin ? 'Built in' : null, pack.linked_by_default ? 'Default' : null].filter(
    (tag) => tag !== null,
  )
  return tags.length === 0 ? about : `${tags.join(', ')}: ${about}`
}

const builtinFirst = (packs: readonly ContextPack[]) => packs.toSorted((a, b) => Number(b.builtin) - Number(a.builtin))

function NewButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Hint text={label}>
      <Button size="icon-xs" variant="ghost" aria-label={label} onClick={onClick}>
        <Plus />
      </Button>
    </Hint>
  )
}

interface ListProps {
  selected: string
  onSelect: (selection: string) => void
  agentChanged: (type: RevisionObjectType, id: string) => boolean
}

function PackItems({ packs, selected, onSelect, agentChanged }: ListProps & { packs: readonly ContextPack[] }) {
  return builtinFirst(packs).map((pack) => (
    <Item
      key={pack.id}
      selected={selected === packSelection(pack.id)}
      onSelect={() => {
        onSelect(packSelection(pack.id))
      }}
      icon={pack.kind === 'role' ? UserRound : Package}
      title={pack.name}
      detail={packDetail(pack)}
      agentChanged={agentChanged('context_pack', pack.id)}
    />
  ))
}

/** The examples no pack has the name of yet; Seti adds each only when the user picks it. */
function examplesToAdd(packs: readonly ContextPack[]): ExampleRole[] {
  const taken = new Set(packs.map((pack) => pack.name))
  return EXAMPLE_ROLES.filter((example) => !taken.has(example.name))
}

/** No roles is the normal start: what a role is, the examples, and the way to write one. */
function NoRoles({
  examples,
  onAdd,
  onExample,
}: {
  examples: readonly ExampleRole[]
  onAdd: () => void
  onExample: (id: ExampleRoleId) => void
}) {
  return (
    <div data-testid="no-roles" className="flex flex-col gap-2 py-2.5 px-2.5 pt-1">
      <p className="text-xs text-muted-foreground">
        No roles yet. A role is a standing brief an agent works under, such as reviewing pull requests; start from an
        example or write your own.
      </p>
      <div className="flex flex-wrap gap-2">
        <ExampleRoleButtons examples={examples} onAdd={onExample} />
        <Hint text="Write a role of your own">
          <Button size="sm" variant="outline" onClick={onAdd}>
            <Plus />
            Add
          </Button>
        </Hint>
      </div>
    </div>
  )
}

const sizeText = (file: ContextFile) =>
  file.exists && file.size !== null ? `${file.size.toLocaleString()} bytes` : 'not created'

function groupFiles(files: readonly ContextFile[]): [string, ContextFile[]][] {
  const groups = new Map<string, ContextFile[]>()
  for (const file of files) {
    groups.set(file.group, [...(groups.get(file.group) ?? []), file])
  }
  return [...groups.entries()]
}

/** The way to the Knowledge page, with how many proposals wait for the user. */
function KnowledgeItem({ selected, onSelect }: Omit<ListProps, 'agentChanged'>) {
  const waiting = useKnowledgeWaiting()
  return (
    <section aria-label="Knowledge">
      <SectionHeader title="Knowledge" />
      <button
        type="button"
        onClick={() => {
          onSelect(knowledgeSelection(waiting > 0 ? 'proposed' : 'approved'))
        }}
        aria-current={selected.startsWith('knowledge:') ? 'page' : undefined}
        className={cn(
          'flex min-h-11 w-full items-center border-border py-2 text-left',
          'gap-2.5 rounded-[10px] border-b-0 px-2.5 hover:bg-accent/60',
          selected.startsWith('knowledge:') && 'bg-accent hover:bg-accent',
        )}
      >
        <Lightbulb className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">Notes</span>
          <span className="block truncate text-muted-foreground text-meta">
            {waiting === 0 ? 'Lessons agents share' : `${String(waiting)} waiting for you`}
          </span>
        </span>
        {waiting > 0 && (
          <span className="rounded-full px-1.5 font-semibold tabular-nums bg-transparent text-meta text-foreground">
            {waiting}
          </span>
        )}
      </button>
    </section>
  )
}

function FileGroups({ files, selected, onSelect, agentChanged }: ListProps & { files: readonly ContextFile[] }) {
  return (
    <section aria-label="Claude Code files">
      <SectionHeader title="Claude Code files" />
      {groupFiles(files).map(([group, groupFilesList]) => (
        <div key={group}>
          <div className="truncate pt-2 pb-1 text-meta text-muted-foreground bg-transparent px-2.5 font-normal">
            {group}
          </div>
          {groupFilesList.map((file) => (
            <Item
              key={file.key}
              selected={selected === file.key}
              onSelect={() => {
                onSelect(file.key)
              }}
              icon={FileText}
              title={file.label}
              detail={sizeText(file)}
              muted={!file.exists}
              agentChanged={agentChanged('context_file', file.key)}
            />
          ))}
        </div>
      ))}
    </section>
  )
}

export function ContextList({
  files,
  packs,
  selected,
  onSelect,
  onAddExample,
  agentChanged,
}: ListProps & {
  files: readonly ContextFile[]
  packs: readonly ContextPack[]
  onAddExample: (id: ExampleRoleId) => void
}) {
  const examples = examplesToAdd(packs)
  const references = packs.filter((pack) => pack.kind === 'reference')
  const roles = packs.filter((pack) => pack.kind === 'role')
  const list = { selected, onSelect, agentChanged }
  const knowledge = <KnowledgeItem key="knowledge" selected={selected} onSelect={onSelect} />
  const fileGroups = <FileGroups key="files" files={files} {...list} />
  const packSection = (
    <section key="packs" aria-label="Context packs">
      <SectionHeader
        title="Context packs"
        count={references.length}
        action={
          <NewButton
            label="New context pack"
            onClick={() => {
              onSelect(NEW_PACK)
            }}
          />
        }
      />
      {references.length === 0 && <CardNote>No packs yet. Create one to attach it to agents.</CardNote>}
      <PackItems packs={references} {...list} />
    </section>
  )
  const roleSection = (
    <section key="roles" aria-label="Roles">
      <SectionHeader
        title="Roles"
        count={roles.length}
        action={
          <div className="flex items-center gap-1">
            {roles.length > 0 && <ExampleRolesMenu examples={examples} onAdd={onAddExample} />}
            <NewButton
              label="New role"
              onClick={() => {
                onSelect(NEW_ROLE)
              }}
            />
          </div>
        }
      />
      {roles.length === 0 && (
        <NoRoles
          examples={examples}
          onExample={onAddExample}
          onAdd={() => {
            onSelect(NEW_ROLE)
          }}
        />
      )}
      <PackItems packs={roles} {...list} />
    </section>
  )
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">{[roleSection, packSection, knowledge, fileGroups]}</div>
  )
}
