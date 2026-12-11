import type { KnowledgeNote, Question } from '@seti/shared'
import { BookOpen, SquareArrowOutUpRight } from 'lucide-react'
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
    <div
      className={cn(
        'mt-3 border border-warning/60 bg-warning/5',
        CALM_CARD,
        'calm:overflow-hidden calm:p-0 calm:[&>section]:border-0',
      )}
    >
      <AgentQuestions title={title} questions={questions} answers={answers} />
      <SubmitBar answers={answers} label="Submit" buttonClassName={cn(CALM_BUTTON, CALM_ANSWER)} />
    </div>
  )
}

function PendingNotes({ taskId, notes }: { taskId: string; notes: readonly KnowledgeNote[] }) {
  return (
    <section
      aria-label="Notes waiting"
      className={cn('mt-3 flex items-start gap-2 border border-warning/60 bg-warning/5 px-3 py-2.5 text-xs', CALM_CARD)}
    >
      <BookOpen aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground" />
      <ul className="min-w-0 flex-1 space-y-1">
        {notes.map((note) => (
          <li key={note.id} className="break-words">
            <span className="font-semibold">Proposes a note:</span> {note.title}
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
      {questions.length > 0 && <PendingQuestions title={title} questions={questions} />}
      {requests.notes.length > 0 && <PendingNotes taskId={taskId} notes={requests.notes} />}
    </>
  )
}
