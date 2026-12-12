import { MessageSquareText, SendHorizontal, Trash2 } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { toast } from '@/lib/toast'
import { COMMENT_MAX } from './line-notes'
import { review, useReview } from './review-draft'

const notesLabel = (count: number) => `${String(count)} ${count === 1 ? 'note' : 'notes'}`

const BUTTON = 'pointer-coarse:h-11 pointer-coarse:px-4'

/** The foot of the Diff tab while notes wait: the count, an overall comment, Discard and Send. */
export function ReviewBar({ taskId }: { taskId: string }) {
  const { draft, sending } = useReview(taskId)
  const confirm = useConfirm()
  const count = draft.notes.length
  if (count === 0) {
    return null
  }
  const send = () => {
    void review.send(taskId).then((error) => {
      if (error !== null) {
        toast.error('Your notes were not sent', { description: error })
      }
    })
  }
  const discard = async () => {
    const ok = await confirm({
      title: 'Discard notes',
      message: `Discard ${notesLabel(count)}?`,
      detail: 'They have not been sent, and the agent will not see them.',
      confirmLabel: 'Discard',
      variant: 'destructive',
    })
    if (ok) {
      review.discard(taskId)
    }
  }
  return (
    <div
      role="region"
      aria-label="Review notes"
      className="flex shrink-0 flex-col gap-2 border-t border-border bg-sidebar px-3 py-2.5"
    >
      <FindableTextarea
        aria-label="Overall comment"
        placeholder="Overall comment (optional)"
        value={draft.comment}
        maxLength={COMMENT_MAX}
        rows={1}
        onChange={(e) => {
          review.comment(taskId, e.target.value)
        }}
        className="max-h-24 min-h-9 rounded-lg bg-background text-ui md:text-ui"
      />
      <div className="flex items-center gap-2">
        <MessageSquareText aria-hidden className="size-4 text-muted-foreground" />
        <span role="status" className="text-ui text-muted-foreground tabular-nums">
          {notesLabel(count)}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="sm" disabled={sending} onClick={() => void discard()} className={BUTTON}>
            <Trash2 />
            Discard
          </Button>
          <Hint text="Sends every note to the agent as one message">
            <Button size="sm" disabled={sending} onClick={send} className={BUTTON}>
              <SendHorizontal />
              {sending ? 'Sending' : 'Send'}
            </Button>
          </Hint>
        </span>
      </div>
    </div>
  )
}
