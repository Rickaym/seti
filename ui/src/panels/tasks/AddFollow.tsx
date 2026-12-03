import type { FollowLifetime, ListedThread } from '@seti/shared'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { LifetimeChoice } from '@/panels/tasks/FollowLifetime'

const SERVICES = [
  ['Slack', 'a channel or message link, or #channel'],
  ['WhatsApp', 'a number or chat id'],
  ['Gmail', 'a thread id, not all mail'],
] as const

/** Follow opens a dialog that has the agent follow a chat or thread it never wrote in (THR-13). */
export function AddFollow({ taskId, onAdded }: { taskId: string; onAdded: (thread: ListedThread) => void }) {
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState('')
  const [lifetime, setLifetime] = useState<FollowLifetime>('kept')
  const [busy, setBusy] = useState(false)

  const add = async () => {
    setBusy(true)
    try {
      onAdded(await apiPost<ListedThread>(`/tasks/${taskId}/threads`, { place, lifetime }))
      setOpen(false)
      setPlace('')
      setLifetime('kept')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Hint text="Follow a channel, chat or thread the agent never wrote in">
        <Button
          size="xs"
          variant="outline"
          className="w-fit pointer-coarse:min-h-11"
          onClick={() => {
            setOpen(true)
          }}
        >
          <Plus />
          Follow
        </Button>
      </Hint>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex flex-col gap-3 sm:max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Follow a chat or thread</DialogTitle>
          </DialogHeader>
          <form
            className="grid gap-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault()
              void add()
            }}
          >
            <Input
              aria-label="Link or id"
              placeholder="Link, #channel, number or thread id"
              value={place}
              onChange={(e) => {
                setPlace(e.target.value)
              }}
            />
            <ul className="grid gap-0.5 text-xs text-muted-foreground">
              {SERVICES.map(([service, what]) => (
                <li key={service}>
                  <span className="font-medium text-foreground">{service}:</span> {what}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Each new message there reaches the agent as an update, at most 10 an hour, while the webhook or Mail
              replies switch for it is on.
            </p>
            <LifetimeChoice value={lifetime} label="How long it lasts" onChange={setLifetime} />
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false)
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy || place.trim() === ''}>
                <Plus />
                Follow
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
