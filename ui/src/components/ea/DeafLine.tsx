import { EarOff, RefreshCw } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useEaCallStore } from './call-context'
import type { CallState } from './call-state'

const DEAF_LINE = 'The EA cannot hear you'

/** Says a live call's audio does not reach the EA, with one press to reconnect it. */
export function DeafLine({ call, touch, className }: { call: CallState; touch: boolean; className?: string }) {
  const store = useEaCallStore()
  if (call.phase !== 'connected' || call.hearing !== 'deaf') {
    return null
  }
  const button = (
    <Button
      size={touch ? 'lg' : 'sm'}
      variant="outline"
      className={cn('calm:rounded-lg', touch ? 'h-11 px-2 text-sm' : 'h-8')}
      onClick={() => void store.recover()}
    >
      <RefreshCw />
      Reconnect
    </Button>
  )
  return (
    <div role="status" className={cn('flex items-center gap-2 px-3 py-1.5 text-destructive', className)}>
      <EarOff className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{DEAF_LINE}</span>
      {touch ? button : <Hint text="Reopen the microphone and rebuild the connection to the EA">{button}</Hint>}
    </div>
  )
}
