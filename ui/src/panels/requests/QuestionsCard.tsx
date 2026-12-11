import type { Question } from '@seti/shared'
import { cn } from '@/lib/utils'
import { AgentQuestions } from '@/panels/questions/QuestionsForm'
import type { Answers } from '@/panels/questions/useAnswers'
import { CALM_CARD } from '@/panels/tasks/calm-classes'

interface QuestionsCardProps {
  title: string
  questions: readonly Question[]
  answers: Answers
}

/** One agent's questions in the Calm request card, the one frame around them wherever they show. */
export function QuestionsCard({ title, questions, answers }: QuestionsCardProps) {
  return (
    <div className={cn('border', CALM_CARD, 'calm:overflow-hidden calm:p-0 calm:[&>section]:border-0')}>
      <AgentQuestions title={title} questions={questions} answers={answers} />
    </div>
  )
}
