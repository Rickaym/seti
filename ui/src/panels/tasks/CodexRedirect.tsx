import { useState } from 'react'
import { Details } from '@/components/motion/Details'
import { Button } from '@/components/ui/button'
import { sendAsUser } from '@/hooks/usePendingSends'
import { toast } from '@/lib/toast'

interface Props {
  runtime: string | null
  editable: boolean
  taskId: string
  busy: boolean
  deny: () => Promise<boolean | null>
}

/** Codex cannot rewrite an approval. Only queue the user's replacement after a confirmed refusal. */
export function CodexRedirect({ runtime, editable, taskId, busy, deny }: Props) {
  const [draft, setDraft] = useState('')
  if (runtime !== 'Codex' || editable) {
    return null
  }
  const redirect = async () => {
    const prompt = draft.trim()
    if (prompt === '' || (await deny()) !== true) {
      return
    }
    const error = await sendAsUser(taskId, prompt)
    if (error !== null) {
      toast.error(`Call denied. Could not send the new instructions. ${error}`)
    }
  }
  return (
    <Details className="text-meta text-muted-foreground">
      <summary className="cursor-pointer hover:text-foreground">Change instructions</summary>
      <p className="my-1">
        Codex cannot edit this call in place. Deny it and send new instructions to the parent agent as a chat message.
        Any new call follows your usual approval rules.
      </p>
      <textarea
        aria-label="New instructions"
        className="w-full rounded-lg border bg-background p-2 text-ui text-foreground"
        rows={3}
        value={draft}
        maxLength={4000}
        disabled={busy}
        onChange={(event) => {
          setDraft(event.target.value)
        }}
      />
      <Button
        size="sm"
        variant="outline"
        type="button"
        disabled={busy || draft.trim() === ''}
        onClick={() => void redirect()}
      >
        Deny and redirect
      </Button>
    </Details>
  )
}
