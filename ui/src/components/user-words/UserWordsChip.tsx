import type { TeamWindow, UserWordsAck } from '@seti/shared'
import { Quote, X } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { apiGet } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useNarrow } from '@/hooks/useMedia'
import { toolName } from '@/lib/tool-summary'
import { UserWordsDetail } from './UserWordsDetail'
import { citedPost, type KnownReceipt } from './user-words'

const CHIP =
  'relative flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-meta text-muted-foreground ' +
  'hover:text-foreground focus-ring touch-hit'
const TITLE = 'Your words'

/** Seti's copy as it stands now, read when the detail opens; null until then or on an older Seti. */
function useFreshReceipt(messageId: number, open: boolean): KnownReceipt | null {
  const [fresh, setFresh] = useState<KnownReceipt | null>(null)
  useEffect(() => {
    if (!open) {
      return undefined
    }
    const controller = new AbortController()
    apiGet<TeamWindow>(`/team/messages?around=${String(messageId)}&limit=1`, controller.signal)
      .then((window) => {
        const message = window.messages.find((entry) => entry.id === messageId)
        if (message?.receipt !== undefined) {
          setFresh({ receipt: message.receipt, citedAt: message.created_at, lapsed: message.receipt.lapsed })
        }
      })
      .catch(() => undefined)
    return () => {
      controller.abort()
    }
  }, [messageId, open])
  return fresh
}

interface ChipProps {
  /** The direct message the receipt is on. */
  messageId: number
  /** Seti's copy as the page already holds it, if it does. */
  known?: KnownReceipt | undefined
  /** What the citing agent was told, for its own transcript. */
  ack?: UserWordsAck | undefined
  /** Who the words were shown to, such as `@handle` or `this agent`. */
  to: string
}

/**
 * Marks a direct message that carries the user's own words one agent showed another; opens Seti's
 * copy in a popover, or a bottom sheet on a phone. It acts on its own click, so it works inside
 * a row that opens on click.
 */
export function UserWordsChip({ messageId, known, ack, to }: ChipProps) {
  const narrow = useNarrow()
  const [open, setOpen] = useState(false)
  const fresh = useFreshReceipt(messageId, open)
  const shown = fresh ?? known ?? null
  const citer = shown === null ? 'an agent' : `@${shown.receipt.handle}`
  const toggle = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setOpen((was) => !was)
  }
  const chip = (
    <button
      type="button"
      className={CHIP}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-testid="user-words-chip"
      onClick={toggle}
    >
      <Quote aria-hidden className="size-3.5 shrink-0" />
      {TITLE}
    </button>
  )
  const detail = <UserWordsDetail known={shown} ack={ack ?? null} to={to} />
  const hint = `Your own words, which ${citer} showed ${to}; Seti copied them from its records`
  if (narrow) {
    return (
      <>
        <Hint text={hint}>{chip}</Hint>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            aria-describedby={undefined}
            className="max-h-[calc(var(--app-height,100dvh)-env(safe-area-inset-top)-1.5rem)] gap-0"
            data-testid="user-words-sheet"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border py-1 pr-1 pl-4">
              <SheetTitle className="min-w-0 flex-1 truncate">{TITLE}</SheetTitle>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Close your words"
                onClick={() => {
                  setOpen(false)
                }}
              >
                <X />
              </Button>
            </div>
            <div className="overflow-y-auto p-4">{detail}</div>
          </SheetContent>
        </Sheet>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint text={hint}>
        <PopoverTrigger asChild>{chip}</PopoverTrigger>
      </Hint>
      <PopoverContent
        align="start"
        aria-label={TITLE}
        className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[26rem] overflow-y-auto"
        data-testid="user-words-popover"
      >
        <p className="text-xs font-medium">{TITLE}</p>
        {detail}
      </PopoverContent>
    </Popover>
  )
}

/** On the citing agent's post_team_chat call, the receipt Seti attached to the message it sent. */
export function CitedWordsChip({ name, result }: { name: string; result: string }) {
  const tool = toolName(name)
  const post = tool.server === 'seti' && tool.name === 'post_team_chat' ? citedPost(result) : null
  if (post === null) {
    return null
  }
  return <UserWordsChip messageId={post.messageId} ack={post.ack} to={post.to ?? 'the other agent'} />
}
