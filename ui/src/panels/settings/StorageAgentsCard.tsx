import {
  FILES_TREE_ROOT,
  filesLinkHash,
  ROOT_SOFT_QUOTA_BYTES,
  type AgentStorage,
  type RootMovePreview,
  type RootStorage,
} from '@seti/shared'
import { BrushCleaning, FolderInput, FolderTree, GitBranch, HardDrive } from 'lucide-react'
import { useState } from 'react'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useBatches } from '@/hooks/useBatches'
import { relativeTime } from '@/lib/time'
import { bytesLabel, sizeLabel } from '@/panels/resources/format'
import { CleanDialog } from './CleanDialog'
import { StorageNightlySwitch } from './StorageNightlySwitch'
import { SettingsCard } from './layout'

/** Rows mounted at first and added each time the end of the list scrolls into view. */
const BATCH = 50

const STATE_WORDS = { running: 'Running', idle: 'Idle', archived: 'Archived' } as const

const treeLink = (taskId: string) =>
  `#${filesLinkHash({ task_id: taskId, root: FILES_TREE_ROOT, path: '', type: 'dir' })}`

/** A root's split from its walk: what a reinstall, a build or a cache makes again, and the rest. */
function rootWords(root: RootStorage): string {
  if (root.size === null || root.rebuildable_bytes === null) {
    return 'rebuildable: measuring'
  }
  const kept = Math.max(0, root.size.bytes - root.rebuildable_bytes)
  return `${bytesLabel(root.rebuildable_bytes)} rebuildable, ${bytesLabel(kept)} to keep`
}

function rebuildableWords(agent: AgentStorage): string {
  if (agent.clean_kept_until !== null) {
    return `/tmp and caches kept until ${agent.clean_kept_until}, after its move`
  }
  if (agent.root !== null) {
    return rootWords(agent.root)
  }
  if (agent.rebuildable_bytes === null) {
    return 'rebuildable: measuring'
  }
  return `${bytesLabel(agent.rebuildable_bytes)} rebuildable`
}

/** How many clones the agent made in the work root, as words; empty when none. */
function clonesWords(agent: AgentStorage): string {
  const clones = agent.folders.filter((folder) => folder.kind === 'clone').length
  if (clones === 0) {
    return ''
  }
  return clones === 1 ? ', 1 clone' : `, ${String(clones)} clones`
}

/** What the nightly clean freed in the agent's folders this week, as words; empty when nothing. */
function nightlyWords(agent: AgentStorage): string {
  return agent.nightly_freed_week_bytes > 0
    ? `, nightly clean freed ${bytesLabel(agent.nightly_freed_week_bytes)} this week`
    : ''
}

/** The finished clones last night's run kept, and why; empty when it kept none. */
function keptWords(agent: AgentStorage): string {
  const total = agent.nightly_kept.reduce((sum, kept) => sum + kept.count, 0)
  if (total === 0) {
    return ''
  }
  const [only] = agent.nightly_kept
  const why =
    agent.nightly_kept.length === 1 && only !== undefined
      ? only.why
      : agent.nightly_kept.map((kept) => `${String(kept.count)} ${kept.why}`).join(', ')
  return `, kept ${String(total)} finished ${total === 1 ? 'clone' : 'clones'} last night: ${why}`
}

function measuredWords(agent: AgentStorage): string {
  const at = agent.size?.measured_at ?? null
  return at === null ? '' : `, measured ${relativeTime(at)}`
}

const QUOTA = bytesLabel(ROOT_SOFT_QUOTA_BYTES)

/** Marks a root over its soft quota; its hint names the biggest folders the agent was told of. */
function QuotaMark({ root }: { root: RootStorage }) {
  const biggest = root.biggest.map((folder) => `${folder.path} ${bytesLabel(folder.bytes)}`).join(', ')
  return (
    <Hint text={`Over the ${QUOTA} soft quota; the agent is told at its next turn. Biggest: ${biggest}`}>
      <Badge variant="warning" className="shrink-0">
        <HardDrive />
        Over {QUOTA}
      </Badge>
    </Hint>
  )
}

/** The clones a week old or more only the agent can clear; its hint names them and why each stays. */
function StaleMark({ agent }: { agent: AgentStorage }) {
  const named = agent.stale_clones.map((clone) => `${clone.path} (${clone.kept})`).join(', ')
  const more = agent.stale_clone_count - agent.stale_clones.length
  const rest = more > 0 ? `, and ${String(more)} more` : ''
  return (
    <Hint text={`Clones older than a week only the agent can clear; it reads this list: ${named}${rest}`}>
      <Badge variant="outline" className="shrink-0">
        <GitBranch />
        {agent.stale_clone_count} stale
      </Badge>
    </Hint>
  )
}

/** What happens to an agent of the older layout: its move into a root, or why it waits or stays. */
function moveWords(move: RootMovePreview): string {
  if (move.state === 'ready') {
    return `Moves into a root of its own at a nightly sweep while idle; it then works in ${move.cwd ?? ''}`
  }
  if (move.state === 'waiting') {
    return `Moves into a root of its own at a nightly sweep, not yet: ${move.reason ?? ''}`
  }
  return `Stays in the older layout: ${move.reason ?? ''}`
}

/** Marks an agent whose folders are in the older layout; its hint says what happens to them. */
function MoveMark({ move }: { move: RootMovePreview }) {
  return (
    <Hint text={moveWords(move)}>
      <Badge variant="outline" className="shrink-0">
        <FolderInput />
        Old layout
      </Badge>
    </Hint>
  )
}

function AgentRow({ agent, onClean }: { agent: AgentStorage; onClean: () => void }) {
  const running = agent.state === 'running'
  const nothing = agent.rebuildable_bytes === 0
  return (
    <li className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
      <div className="min-w-40 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <a
            href={treeLink(agent.task_id)}
            className="flex min-w-28 shrink items-center gap-1.5 hover:underline pointer-coarse:min-h-11"
          >
            <FolderTree className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm">{agent.title}</span>
          </a>
          {agent.root?.over_quota === true && <QuotaMark root={agent.root} />}
          {agent.stale_clone_count > 0 && <StaleMark agent={agent} />}
          {agent.move !== null && <MoveMark move={agent.move} />}
        </div>
        <div className="text-meta text-muted-foreground">
          {STATE_WORDS[agent.state]}, active {relativeTime(agent.last_activity)}, {rebuildableWords(agent)}
          {clonesWords(agent)}
          {nightlyWords(agent)}
          {keptWords(agent)}
          {measuredWords(agent)}
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <span className="text-right tabular-nums">{sizeLabel(agent.size)}</span>
        <StorageNightlySwitch agent={agent} />
        <Hint text={running ? 'Clean waits until the agent stops' : 'Remove rebuildable folders after a preview'}>
          <span>
            <Button
              variant="outline"
              size="sm"
              aria-label={`Clean ${agent.title}`}
              disabled={running || nothing}
              onClick={onClean}
            >
              <BrushCleaning />
              <span className="max-sm:sr-only">Clean</span>
            </Button>
          </span>
        </Hint>
      </div>
    </li>
  )
}

/** One row per agent, largest first, each linking to its tree and offering Clean. */
export function StorageAgentsCard({ agents }: { agents: readonly AgentStorage[] }) {
  const [cleaning, setCleaning] = useState<AgentStorage | null>(null)
  const { shown, sentinel } = useBatches(agents.length, BATCH)
  return (
    <SettingsCard fold title="Agents">
      {agents.length === 0 ? (
        <CardNote>No agents yet.</CardNote>
      ) : (
        <>
          <ul aria-label="Agents by size" className="divide-y divide-border">
            {agents.slice(0, shown).map((agent) => (
              <AgentRow
                key={agent.task_id}
                agent={agent}
                onClean={() => {
                  setCleaning(agent)
                }}
              />
            ))}
          </ul>
          {shown < agents.length && <div ref={sentinel} className="h-8" />}
        </>
      )}
      {cleaning !== null && (
        <CleanDialog
          taskId={cleaning.task_id}
          title={cleaning.title}
          onClose={() => {
            setCleaning(null)
          }}
        />
      )}
    </SettingsCard>
  )
}
