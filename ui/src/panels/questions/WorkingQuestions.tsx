import { MessageCircleQuestion } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useValuePop } from '@/components/motion/use-value-pop'
import { workingQuestionsText } from './working-questions'

/** The question icon, with the count once there is more than one. */
export function QuestionsGlyph({ count }: { count: number }) {
  const ref = useValuePop<HTMLSpanElement>(count)
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
      <MessageCircleQuestion aria-hidden className="size-3.5" />
      {count > 1 && <span ref={ref}>{count}</span>}
    </span>
  )
}

/** A row's quiet mark for a working agent's open questions; nothing while there are none. */
export function WorkingQuestionsMark({ count }: { count: number }) {
  if (count === 0) {
    return null
  }
  const text = workingQuestionsText(count)
  return (
    <Hint text={text}>
      <span
        role="img"
        aria-label={text}
        data-working-questions={count}
        className="flex text-meta text-muted-foreground"
      >
        <QuestionsGlyph count={count} />
      </span>
    </Hint>
  )
}

/** Says the agent that asks works on meanwhile, as its questions do not hold it. */
export function StillWorking() {
  return (
    <Hint text="Your answers reach it at its next step">
      <span data-still-working="" className="shrink-0 text-xs text-muted-foreground">
        Still working
      </span>
    </Hint>
  )
}
