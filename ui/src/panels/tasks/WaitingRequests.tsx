import type { KnowledgeNote, Question } from '@seti/shared'
import { BookOpen, MessageCircleQuestion, Reply } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useAgentRequests } from '@/hooks/useRequests'
import { questionCalls } from '@/lib/agent-requests'
import { openRequestsIn } from '@/panels/requests/open-requests'

function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      {icon}
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
    </li>
  )
}

function QuestionRow({ call }: { call: readonly Question[] }) {
  return (
    <Row icon={<MessageCircleQuestion aria-hidden className="mt-px size-3.5 shrink-0 text-warning-text" />}>
      <p className="font-semibold">{call.length === 1 ? 'Asks you' : `Asks you ${String(call.length)} questions`}</p>
      {call.map((question) => (
        <p key={question.id} className="line-clamp-3 break-words">
          {question.kind === 'secret' ? `The secret ${question.header}` : question.prompt}
        </p>
      ))}
    </Row>
  )
}

function NoteRow({ note }: { note: KnowledgeNote }) {
  return (
    <Row icon={<BookOpen aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground" />}>
      <p className="font-semibold">Proposes a note</p>
      <p className="line-clamp-2 break-words">{note.title}</p>
    </Row>
  )
}

/**
 * The agent's questions and proposed notes, pinned under its transcript while they wait, read
 * from the same list as the Requests page so a request it shows there always shows here too.
 */
export function WaitingRequests({ taskId }: { taskId: string }) {
  const { requests } = useAgentRequests(taskId)
  const calls = questionCalls(requests.questions)
  if (calls.length === 0 && requests.notes.length === 0) {
    return null
  }
  return (
    <section
      aria-label="Requests waiting"
      className="mt-3 flex items-start gap-2 border border-warning/60 bg-warning/5 px-3 py-2.5 text-xs"
    >
      <ul className="min-w-0 flex-1 space-y-2">
        {calls.map((call) => (
          <QuestionRow key={call[0]?.group_id} call={call} />
        ))}
        {requests.notes.map((note) => (
          <NoteRow key={note.id} note={note} />
        ))}
      </ul>
      <Button
        size="sm"
        className="pointer-coarse:h-11"
        onClick={() => {
          openRequestsIn(taskId)
        }}
      >
        <Reply aria-hidden />
        Answer
      </Button>
    </section>
  )
}
