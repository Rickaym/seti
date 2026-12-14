import type { KnowledgeNote, KnowledgeSummary } from '@seti/shared'
import { CheckCheck, Hourglass, Inbox } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { refreshKnowledgeWaiting } from '@/hooks/useKnowledgeWaiting'
import { navigate } from '@/lib/route'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { CalmContextPage } from '@/panels/context/EditorFrame'
import { KNOWLEDGE_VIEWS, knowledgeSelection, type KnowledgeView } from '@/panels/context/selection'
import { KnowledgeCard } from '@/panels/knowledge/KnowledgeCard'

const VIEWS = {
  proposed: { label: 'Proposed', icon: Inbox, empty: 'No proposals wait. Agents propose notes as they learn.' },
  approved: { label: 'Approved', icon: CheckCheck, empty: 'No approved notes yet.' },
  stale: { label: 'Stale', icon: Hourglass, empty: 'No stale notes. Notes go stale when checks fail or age out.' },
} as const

const isView = (value: string): value is KnowledgeView => (KNOWLEDGE_VIEWS as readonly string[]).includes(value)

const ABOUT = 'Lessons agents propose. Only notes you approve reach other agents, as titles in their instructions.'

/** The views as a segmented control beside the title, without their icons. */
const CALM_LIST = 'h-auto gap-0.5 rounded-[11px] bg-accent p-0.5 group-data-horizontal/tabs:h-auto'
const CALM_TRIGGER = cn(
  'h-7 flex-none rounded-[8px] px-2.5 text-ui text-muted-foreground pointer-coarse:min-h-10 [&>svg]:hidden',
  'data-active:bg-popover data-active:shadow-sm dark:data-active:border-transparent dark:data-active:bg-popover',
)

function ViewTabs({ view, summary }: { view: KnowledgeView; summary: KnowledgeSummary | null }) {
  const count = (name: KnowledgeView) => (name === 'approved' ? null : (summary?.[name] ?? null))
  return (
    <Tabs
      value={view}
      onValueChange={(value) => {
        if (isView(value)) {
          navigate('context', knowledgeSelection(value))
        }
      }}
    >
      <TabsList variant="default" aria-label="Notes" className={CALM_LIST}>
        {KNOWLEDGE_VIEWS.map((name) => {
          const Icon = VIEWS[name].icon
          const shown = count(name)
          return (
            <TabsTrigger key={name} value={name} className={CALM_TRIGGER}>
              <Icon />
              {VIEWS[name].label}
              {shown !== null && shown > 0 && (
                <span className="text-meta text-muted-foreground tabular-nums">{shown}</span>
              )}
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )
}

/**
 * Notes agents propose, the user approves, and that go stale. A proposal never holds an agent
 * up, so it shows here and on the Context badge, never in Needs you.
 */
export function KnowledgePage({ view }: { view: KnowledgeView }) {
  const [notes, setNotes] = useState<KnowledgeNote[] | null>(null)
  const [summary, setSummary] = useState<KnowledgeSummary | null>(null)
  const load = useCallback(() => {
    Promise.all([apiGet<KnowledgeNote[]>(`/knowledge?status=${view}`), apiGet<KnowledgeSummary>('/knowledge/summary')])
      .then(([nextNotes, nextSummary]) => {
        setNotes(nextNotes)
        setSummary(nextSummary)
      })
      .catch((e: unknown) => toast.error(errorText(e)))
    refreshKnowledgeWaiting()
  }, [view])
  useEffect(load, [load])
  const empty = notes?.length === 0 && <p className="text-sm text-muted-foreground">{VIEWS[view].empty}</p>
  const cards = notes?.map((note) => <KnowledgeCard key={note.id} note={note} onChanged={load} />)
  return (
    <CalmContextPage title="Knowledge" description={ABOUT} tools={<ViewTabs view={view} summary={summary} />}>
      <div className="flex flex-col gap-2.5">
        {empty}
        {cards}
      </div>
    </CalmContextPage>
  )
}
