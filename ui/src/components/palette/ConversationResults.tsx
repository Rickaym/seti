import { listedStatus, type ConversationHit, type ConversationRole } from '@seti/shared'
import { Bot, ChevronDown, Inbox, Sparkles, User } from 'lucide-react'
import { useRef, type ComponentType } from 'react'
import { Planet } from '@/components/Planet'
import type { GlyphState } from '@/components/glyph-name'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { useNearViewport } from '@/hooks/useNearViewport'
import { useTasks } from '@/hooks/useTasks'
import { ageLabel } from '@/lib/time'
import { ArchivedPill } from '@/panels/tasks/StatusPill'
import { MatchLine } from './MatchLine'
import { groupByAgent, hitValue, MORE_HITS } from './conversation-values'
import type { ConversationSearch } from './useConversationSearch'

const ROLE_ICONS: Record<ConversationRole, ComponentType<{ className?: string }>> = {
  user: User,
  agent: Bot,
  update: Inbox,
}

const ROLE_NAMES: Record<ConversationRole, string> = { user: 'You', agent: 'Agent', update: 'Update' }

/** The words the search matched, as the snippet spells them. */
const matchedWords = (hit: ConversationHit) => hit.matches.map(([start, end]) => hit.snippet.slice(start, end))

/** The snippet with its Markdown drawn and its matches marked, parsed once it nears the screen. */
function Snippet({ hit }: { hit: ConversationHit }) {
  const ref = useRef<HTMLSpanElement>(null)
  const near = useNearViewport(ref, true)
  return (
    <span ref={ref} className="line-clamp-2 break-words">
      {near ? <MarkdownLine text={hit.snippet} marks={matchedWords(hit)} /> : hit.snippet}
    </span>
  )
}

/** The planet an agent shows in lists: its live state, or archived. */
function useGlyphOf(): (hit: ConversationHit) => GlyphState {
  const { tasks } = useTasks()
  return (hit) => {
    if (hit.archived) {
      return 'archived'
    }
    const task = tasks.find((entry) => entry.id === hit.task_id)
    return task === undefined ? 'idle' : listedStatus(task)
  }
}

interface RowProps {
  hit: ConversationHit
  related?: boolean
  glyph: GlyphState
  onOpen: (hit: ConversationHit) => void
}

function HitRow({ hit, related = false, glyph, onOpen }: RowProps) {
  const Icon = ROLE_ICONS[hit.role]
  return (
    <CommandItem
      value={hitValue(hit, related)}
      onSelect={() => {
        onOpen(hit)
      }}
      className="items-start"
    >
      {related ? (
        <Planet state={glyph} color={hit.task_color} label={null} />
      ) : (
        <Icon className="mt-0.5 text-muted-foreground" aria-label={ROLE_NAMES[hit.role]} />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <Snippet hit={hit} />
        {related && <span className="truncate text-meta text-muted-foreground">{hit.task_title}</span>}
      </span>
      {hit.archived && <ArchivedPill />}
      <span className="shrink-0 text-meta text-muted-foreground">{ageLabel(hit.at)}</span>
    </CommandItem>
  )
}

function AgentHeading({ hit, glyph }: { hit: ConversationHit; glyph: GlyphState }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Planet state={glyph} color={hit.task_color} label={null} />
      <span className="truncate">{hit.task_title}</span>
    </span>
  )
}

/** A calm line in place of results: a hint, progress, nothing found or a plain error. */
export function ConversationNote({ search }: { search: ConversationSearch }) {
  const text = noteText(search)
  return text === null ? null : (
    <p role="status" className="px-3 py-6 text-center text-ui text-muted-foreground">
      {text}
    </p>
  )
}

function noteText(search: ConversationSearch): string | null {
  if (search.query === '') {
    return "Type a few words to find them in every agent's conversation."
  }
  if (search.searching) {
    return 'Searching...'
  }
  if (search.error !== null) {
    return search.error
  }
  if (search.hits.length > 0 || search.related.length > 0) {
    return null
  }
  return search.timedOut
    ? 'The search took too long. Add a word to narrow it.'
    : 'No message matches. Archived agents show only under Related.'
}

/** Exact hits grouped by agent, a row for more, then related messages in their own group. */
export function ConversationResults({
  search,
  onOpen,
  onSetup,
}: {
  search: ConversationSearch
  onOpen: (hit: ConversationHit) => void
  /** Opens where matching by meaning is set up. */
  onSetup: () => void
}) {
  const glyphOf = useGlyphOf()
  return (
    <>
      {groupByAgent(search.hits).map((group) => {
        const [lead] = group
        return lead === undefined ? null : (
          <CommandGroup key={lead.task_id} heading={<AgentHeading hit={lead} glyph={glyphOf(lead)} />}>
            {group.map((hit) => (
              <HitRow key={hit.message_id} hit={hit} glyph={glyphOf(hit)} onOpen={onOpen} />
            ))}
          </CommandGroup>
        )
      })}
      {search.hasMore && (
        <CommandGroup>
          <CommandItem value={MORE_HITS} onSelect={search.more} disabled={search.loadingMore}>
            <ChevronDown className="text-muted-foreground" />
            <span className="flex-1">{search.loadingMore ? 'Loading...' : 'More messages'}</span>
          </CommandItem>
        </CommandGroup>
      )}
      {search.related.length > 0 && (
        <CommandGroup
          heading={
            <span className="flex items-center gap-1.5">
              <Sparkles className="size-3.5" aria-hidden="true" />
              Related
            </span>
          }
        >
          {search.related.map((hit) => (
            <HitRow key={hit.message_id} hit={hit} related glyph={glyphOf(hit)} onOpen={onOpen} />
          ))}
        </CommandGroup>
      )}
      <MatchLine mode={search.relatedMode} off={search.relatedOff} onSetup={onSetup} />
    </>
  )
}
