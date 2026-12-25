import { Headset } from 'lucide-react'
import { useId, useRef } from 'react'
import { useCoarsePointer } from '@/hooks/useMedia'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { AutoJoinPrompt } from './AutoJoinPrompt'
import { EaDetails } from './EaDetails'
import { CallLight, CallWord, UnreadBadge } from './LiveParts'
import { useAutoJoinStatus, useEaCall, useEaCallStore } from './call-context'
import { callActive } from './call-state'
import { CALL_SHORTCUT } from './call-status'
import { useDisclosure } from './useDisclosure'
import { setupNeed, useEaHealth } from './useEaHealth'

const ITEM =
  'flex h-full min-w-11 items-center justify-center gap-1.5 px-2 whitespace-nowrap outline-none hover:bg-foreground/10 focus-visible:bg-foreground/10'

/**
 * The EA at the phone strip's end while a call is on or waits for a tap to listen: one small
 * light whose press opens the call's sheet. The words stay for screen readers.
 */
export function EaItem() {
  const store = useEaCallStore()
  const call = useEaCall()
  const need = setupNeed(useEaHealth().state)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const touch = useCoarsePointer()
  const disclosure = useDisclosure(root, panel)
  const details = useId()
  const active = callActive(call.phase)
  const start = () => {
    if (need === null) {
      void store.connect()
    } else {
      navigate('ea')
    }
  }
  return (
    <div
      ref={root}
      role="group"
      aria-label="EA"
      className="relative flex h-full min-w-0 items-stretch"
      data-testid="ea-item"
      data-join={useAutoJoinStatus()}
      {...disclosure.handlers}
    >
      {active ? (
        <div className="flex h-full min-w-0 items-stretch" data-testid="ea-bar">
          <button
            type="button"
            aria-label="EA call controls"
            aria-expanded={disclosure.open}
            aria-controls={details}
            onClick={disclosure.toggle}
            className={ITEM}
          >
            <CallLight call={call} />
            <span className="sr-only">EA</span>
            <CallWord call={call} className="sr-only" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          aria-label={touch ? 'EA' : 'Start an EA call'}
          aria-keyshortcuts={touch ? undefined : CALL_SHORTCUT.aria}
          aria-expanded={touch ? disclosure.open : undefined}
          aria-controls={touch ? details : undefined}
          onClick={need === null && !touch ? start : disclosure.toggle}
          className={cn(ITEM, 'text-muted-foreground')}
        >
          <Headset className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="font-semibold tracking-wider">EA</span>
        </button>
      )}
      <AutoJoinPrompt />
      <UnreadBadge className="relative touch-hit" />
      <EaDetails
        open={disclosure.open}
        id={details}
        call={call}
        need={need}
        touch={touch}
        panel={panel}
        onClose={disclosure.close}
      />
    </div>
  )
}
