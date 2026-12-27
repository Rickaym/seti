import { Hint } from '@/components/Hint'
import { useValuePop } from '@/components/motion/use-value-pop'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { asleep, type CallState } from './call-state'
import { barStatus, LIGHT, listeningLocally, LOCAL_HINT, statusOf, type Light } from './call-status'
import { useEaUnread } from './useEaInbox'

function wakeLook(call: CallState): 'asleep' | 'awake' | undefined {
  if (call.wake?.enabled !== true) {
    return undefined
  }
  return asleep(call) ? 'asleep' : 'awake'
}

/** The call's light: round and neutral, a ring while it connects, red only when it fails. */
export function CallLight({ call, light, className }: { call: CallState; light?: Light; className?: string }) {
  return (
    <span
      className={cn('size-1.5 shrink-0 rounded-full', LIGHT[light ?? statusOf(call).light], className)}
      data-testid="ea-light"
      data-wake={wakeLook(call)}
    />
  )
}

/** The call's state in a word or two, such as Listening, with the local-listening hint. */
export function CallWord({ call, className }: { call: CallState; className?: string }) {
  return (
    <Hint text={listeningLocally(call) ? LOCAL_HINT : undefined}>
      <span className={className} data-testid="ea-bar-status">
        {barStatus(call)}
      </span>
    </Hint>
  )
}

/** Inbox items the user has not seen, with a press that opens the EA chat where they are. */
export function UnreadBadge({ className }: { className?: string }) {
  const { data } = useEaUnread()
  const unread = data?.unread ?? 0
  const waiting = data?.waiting ?? 0
  const ref = useValuePop<HTMLSpanElement>(unread + waiting)
  if (unread + waiting === 0) {
    return null
  }
  const parts = [
    unread > 0 ? `${String(unread)} new in the EA chat` : '',
    waiting > 0 ? `${String(waiting)} waiting for the EA` : '',
  ]
  const label = parts.filter((part) => part !== '').join(', ')
  return (
    <Hint text={label}>
      <button
        type="button"
        aria-label={label}
        data-testid="ea-unread"
        onClick={() => {
          navigate('ea')
        }}
        className={cn('focus-ring flex shrink-0 items-center rounded-md px-1 hover:bg-accent', className)}
      >
        <span
          ref={ref}
          className="min-w-4 rounded-full bg-primary px-1 text-center text-meta font-medium text-primary-foreground tabular-nums"
        >
          {unread + waiting}
        </span>
      </button>
    </Hint>
  )
}
