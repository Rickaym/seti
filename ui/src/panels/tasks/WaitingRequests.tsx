import type { KnowledgeNote, Question } from '@seti/shared'
import { BookOpen, SquareArrowOutUpRight } from 'lucide-react'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { LeavingList } from '@/components/motion/Leaving'
import { Button } from '@/components/ui/button'
import { useAgentRequests } from '@/hooks/useRequests'
import { questionCalls } from '@/lib/agent-requests'
import { cn } from '@/lib/utils'
import { AgentQuestions, SubmitBar } from '@/panels/questions/QuestionsForm'
import { useAnswers } from '@/panels/questions/useAnswers'
import { openRequestsIn } from '@/panels/requests/open-requests'
import { CALM_ANSWER, CALM_BUTTON, CALM_CARD } from '@/panels/tasks/calm-classes'

/** The agent's open questions as the Requests page shows them, answered here with one Submit. */
function PendingQuestions({ title, questions }: { title: string; questions: readonly Question[] }) {
  const answers = useAnswers(questions)
  return (
    <div className={cn('mt-3 border', CALM_CARD, 'overflow-hidden p-0 [&>section]:border-0')}>
      <AgentQuestions title={title} questions={questions} answers={answers} />
      <SubmitBar answers={answers} label="Submit" buttonClassName={cn(CALM_BUTTON, CALM_ANSWER)} />
    </div>
  )
}

function PendingNotes({ taskId, notes }: { taskId: string; notes: readonly KnowledgeNote[] }) {
  return (
    <section aria-label="Notes waiting" className={cn('mt-3 flex items-start gap-2 border', CALM_CARD)}>
      <BookOpen aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground" />
      <ul className="min-w-0 flex-1 space-y-1">
        {notes.map((note) => (
          <li key={note.id} className="break-words">
            <span className="font-semibold">Proposes a note:</span> <MarkdownLine text={note.title} />
          </li>
        ))}
      </ul>
      <Button
        size="sm"

        onClick={() => {
          openRequestsIn(taskId)
        }}
      >
        <SquareArrowOutUpRight aria-hidden />
        Open
      </Button>
    </section>
  )
}

/**
 * The agent's open questions, answered in place, and the notes it proposed, pinned under its
 * transcript. They come from the list the Requests page reads, so what waits there shows here.
 */
export function WaitingRequests({ taskId, title }: { taskId: string; title: string }) {
  const { requests } = useAgentRequests(taskId)
  const questions = questionCalls(requests.questions).flat()
  return (
    <>
      <LeavingList items={questions.length > 0 ? [questions] : []} keyOf={() => 'questions'}>
        {(shown) => <PendingQuestions title={title} questions={shown} />}
      </LeavingList>
      <LeavingList items={requests.notes.length > 0 ? [requests.notes] : []} keyOf={() => 'notes'}>
        {(notes) => <PendingNotes taskId={taskId} notes={notes} />}
      </LeavingList>
    </>
  )
}
