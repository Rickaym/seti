import { listedStatus, type RequestKind, type TaskListEntry } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import { CalmPageBar } from '@/components/CalmPageBar'
import { RelativeTime } from '@/components/RelativeTime'
import { StatusGlyph } from '@/components/StatusGlyph'
import { LeavingList } from '@/components/motion/Leaving'
import { outcomeOf } from '@/components/motion/presence'
import { useValuePop } from '@/components/motion/use-value-pop'
import { Button } from '@/components/ui/button'
import { useNarrow } from '@/hooks/useMedia'
import { useScopedRequests } from '@/hooks/useScope'
import { useTasks } from '@/hooks/useTasks'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { KnowledgeCard } from '@/panels/knowledge/KnowledgeCard'
import { SubmitBar } from '@/panels/questions/QuestionsForm'
import { StillWorking } from '@/panels/questions/WorkingQuestions'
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

const idOf = ({ id }: { id: string }) => id

/**
 * Who asked and when, whether it works on meanwhile, and Open, which jumps to the agent; notes
 * from the EA or you have no Open.
 */
function AskedBy({ group, working }: { group: RequestGroup; working: boolean }) {
  const { taskId } = group
  return (
    <div className="flex min-w-0 items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">{group.title}</span>
      <span aria-hidden>&middot;</span>
      <RelativeTime iso={group.since} className="shrink-0 tabular-nums" />
      {working && (
        <>
          <span aria-hidden>&middot;</span>
          <StillWorking />
        </>
      )}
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
  return (
    <>
      {kind === 'notes' && (
        <LeavingList items={group.notes} keyOf={idOf} grow>
          {(note) => (
            <KnowledgeCard
              note={note}
              onChanged={() => {
                onAnswered(note.id)
              }}
            />
          )}
        </LeavingList>
      )}
      {kind === 'access' && (
        <LeavingList items={group.access} keyOf={idOf} grow>
          {(request, settle) => (
            <ChangeCard
              request={request}
              onAnswered={(decision) => {
                settle(outcomeOf(decision))
                onAnswered(request.id)
              }}
            />
          )}
        </LeavingList>
      )}
      {(kind === 'tools' || kind === 'plans') && (
        <LeavingList items={group[kind]} keyOf={idOf} grow>
          {(request, settle) => (
            <PermissionCard
              request={request}
              onAnswered={(decision) => {
                settle(outcomeOf(decision))
                onAnswered(request.id)
              }}
            />
          )}
        </LeavingList>
      )}
    </>
  )
}

interface SectionProps {
  kind: RequestKind
  /** The agents that ask for this kind. */
  groups: readonly RequestGroup[]
  answers: Answers
  onAnswered: (id: string) => void
}

/** Whether the agent behind a group of questions works on while they wait. */
const worksOn = (kind: RequestKind, group: RequestGroup, tasks: readonly TaskListEntry[]) => {
  const task = kind === 'questions' ? tasks.find((each) => each.id === group.taskId) : undefined
  return task !== undefined && listedStatus(task) === 'running'
}

/** Every pending request of one kind across agents, under its name and count. */
function KindSection({ kind, groups: asking, answers, onAnswered }: SectionProps) {
  const { tasks } = useTasks()
  const count = asking.reduce((sum, group) => sum + sizeOf(group, kind), 0)
  const countRef = useValuePop<HTMLSpanElement>(count)
  const label = KIND_LABEL[kind]
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      <h2 className="flex items-center gap-2 text-ui font-semibold">
        {HOLDS.has(kind) && <StatusGlyph state="blocked" size="count" label={null} />}
        {label}
        <span ref={countRef} className="inline-block font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      </h2>
      <LeavingList items={asking} keyOf={(group) => group.key} grow>
        {(group) => (
          <section
            aria-label={`Requests from ${group.title}`}
            data-task-id={group.taskId ?? undefined}
            className="flex flex-col gap-1.5"
          >
            <AskedBy group={group} working={worksOn(kind, group, tasks)} />
            <KindCards kind={kind} group={group} answers={answers} onAnswered={onAnswered} />
          </section>
        )}
      </LeavingList>
    </section>
  )
}

/** The kinds that have requests waiting, in the page's order, each with the agents that ask. */
const kindSections = (groups: readonly RequestGroup[]) =>
  ORDER.flatMap((kind) => {
    const asking = groups.filter((group) => sizeOf(group, kind) > 0)
    return asking.length === 0 ? [] : [{ kind, groups: asking }]
  })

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
          <LeavingList items={kindSections(list.groups)} keyOf={(section) => section.kind} grow>
            {({ kind, groups }) => (
              <KindSection kind={kind} groups={groups} answers={list.answers} onAnswered={list.answered} />
            )}
          </LeavingList>
          <AckSection />
        </div>
      </div>
      {(list.answers.total > 0 || list.answers.summary !== null) && (
        <SubmitBar answers={list.answers} label="Submit all" buttonClassName={cn(CALM_BUTTON, CALM_ANSWER)} />
      )}
    </div>
  )
}
