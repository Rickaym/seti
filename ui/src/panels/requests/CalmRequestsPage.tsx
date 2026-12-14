import type { RequestKind } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import { CalmPageBar } from '@/components/CalmPageBar'
import { RelativeTime } from '@/components/RelativeTime'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Button } from '@/components/ui/button'
import { useNarrow } from '@/hooks/useMedia'
import { useScopedRequests } from '@/hooks/useScope'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { KnowledgeCard } from '@/panels/knowledge/KnowledgeCard'
import { SubmitBar } from '@/panels/questions/QuestionsForm'
import type { Answers } from '@/panels/questions/useAnswers'
import { AckSection } from '@/panels/requests/AckSection'
import { KindFilterBar } from '@/panels/requests/KindFilter'
import { QuestionsCard } from '@/panels/requests/QuestionsCard'
import { KIND_LABEL, kindsWaiting, type RequestGroup } from '@/panels/requests/groups'
import { REQUESTS } from '@/panels/requests/label'
import { useRequestsList } from '@/panels/requests/useRequestsList'
import { ChangeCard } from '@/panels/tasks/ChangeRequests'
import { PermissionCard } from '@/panels/tasks/PermissionRequests'
import { CALM_ANSWER, CALM_BUTTON } from '@/panels/tasks/calm-classes'

/** Kinds in the order the page lists them: what holds an agent up first. */
const ORDER: readonly RequestKind[] = ['tools', 'plans', 'questions', 'access', 'notes']

/** Kinds whose requests stop an agent until the user answers, marked with the needs-you sign. */
const HOLDS: ReadonlySet<RequestKind> = new Set(['tools', 'plans', 'questions'])

const sizeOf = (group: RequestGroup, kind: RequestKind) => group[kind].length

/** Who asked and when, and Open, which jumps to the agent; notes from the EA or you have no Open. */
function AskedBy({ group }: { group: RequestGroup }) {
  const { taskId } = group
  return (
    <div className="flex min-w-0 items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">{group.title}</span>
      <span aria-hidden>&middot;</span>
      <RelativeTime iso={group.since} className="shrink-0 tabular-nums" />
      {taskId !== null && (
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-7 rounded-lg px-2 text-muted-foreground pointer-coarse:h-11"
          aria-label={`Open ${group.title}`}
          onClick={() => {
            navigate('agents', taskId)
          }}
        >
          Open
          <ChevronRight />
        </Button>
      )}
    </div>
  )
}

interface KindProps {
  kind: RequestKind
  group: RequestGroup
  answers: Answers
  onAnswered: (id: string) => void
}

/** One agent's requests of one kind, each in the same card its chat shows. */
function KindCards({ kind, group, answers, onAnswered }: KindProps) {
  if (kind === 'questions') {
    return <QuestionsCard title={group.title} questions={group.questions} answers={answers} />
  }
  const done = (id: string) => () => {
    onAnswered(id)
  }
  return (
    <>
      {kind === 'notes' &&
        group.notes.map((note) => <KnowledgeCard key={note.id} note={note} onChanged={done(note.id)} />)}
      {kind === 'access' &&
        group.access.map((request) => <ChangeCard key={request.id} request={request} onAnswered={done(request.id)} />)}
      {(kind === 'tools' || kind === 'plans') &&
        group[kind].map((request) => (
          <PermissionCard key={request.id} request={request} onAnswered={done(request.id)} />
        ))}
    </>
  )
}

interface SectionProps {
  kind: RequestKind
  groups: readonly RequestGroup[]
  answers: Answers
  onAnswered: (id: string) => void
}

/** Every pending request of one kind across agents, under its name and count. */
function KindSection({ kind, groups, answers, onAnswered }: SectionProps) {
  const asking = groups.filter((group) => sizeOf(group, kind) > 0)
  if (asking.length === 0) {
    return null
  }
  const count = asking.reduce((sum, group) => sum + sizeOf(group, kind), 0)
  const label = KIND_LABEL[kind]
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      <h2 className="flex items-center gap-2 text-ui font-semibold">
        {HOLDS.has(kind) && <StatusGlyph state="blocked" size="count" label={null} />}
        {label}
        <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
      </h2>
      {asking.map((group) => (
        <section
          key={group.key}
          aria-label={`Requests from ${group.title}`}
          data-task-id={group.taskId ?? undefined}
          className="flex flex-col gap-1.5"
        >
          <AskedBy group={group} />
          <KindCards kind={kind} group={group} answers={answers} onAnswered={onAnswered} />
        </section>
      ))}
    </section>
  )
}

/** Shown when nothing waits: one line, nothing drawn. */
function NothingWaits() {
  return <p className="py-16 text-center text-sm text-muted-foreground">Nothing waits on you.</p>
}

/**
 * The Requests page: every pending ask grouped by kind, the filter in the
 * header, each answered in place with the chat's own card, then the rows Seti answered for you.
 */
export function CalmRequestsPage() {
  const { requests } = useScopedRequests()
  const list = useRequestsList(requests, undefined)
  const kinds = kindsWaiting(list.counts).length
  const waiting = kinds > 0
  const narrow = useNarrow()
  const filter =
    kinds > 1 ? <KindFilterBar counts={list.counts} value={list.kind} onChange={list.setFilter} /> : undefined
  return (
    <div className="flex h-full min-h-0 flex-col">
      <CalmPageBar title={REQUESTS.label} actions={narrow ? undefined : filter} below={narrow ? filter : undefined} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 max-md:px-3 max-md:py-4">
        <div className="mx-auto flex max-w-190 flex-col gap-7">
          {!waiting && <NothingWaits />}
          {ORDER.map((kind) => (
            <KindSection
              key={kind}
              kind={kind}
              groups={list.groups}
              answers={list.answers}
              onAnswered={list.answered}
            />
          ))}
          <AckSection />
        </div>
      </div>
      {(list.answers.total > 0 || list.answers.summary !== null) && (
        <SubmitBar answers={list.answers} label="Submit all" buttonClassName={cn(CALM_BUTTON, CALM_ANSWER)} auto />
      )}
    </div>
  )
}
