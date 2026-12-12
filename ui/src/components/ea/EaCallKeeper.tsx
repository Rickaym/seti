import { Phone, PhoneOff } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useCommands } from '@/components/palette/useCommands'
import { navigate } from '@/lib/route'
import { toast } from '@/lib/toast'
import { useEaCall, useEaCallStore } from './call-context'
import { callActive, type CallState } from './call-state'
import { CALL_SHORTCUT, isCallShortcut } from './call-status'
import { setupNeed, useEaHealth } from './useEaHealth'
import { useJoinOnOpen } from './useJoinOnOpen'

/** Says why each attempt failed, on any page; a call Seti joined itself retries quietly. */
function useFailureToast({ failure, error }: CallState) {
  const seen = useRef(failure)
  useEffect(() => {
    if (failure === null || failure === seen.current || failure.auto) {
      return
    }
    seen.current = failure
    toast.error(failure.dropped ? 'The EA call ended' : 'The EA call could not start', {
      description: error ?? undefined,
    })
  }, [failure, error])
}

function useCallShortcut(onPress: () => void) {
  const handler = useRef(onPress)
  useEffect(() => {
    handler.current = onPress
  })
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isCallShortcut(e) && !e.defaultPrevented) {
        e.preventDefault()
        if (!e.repeat) {
          handler.current()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])
}

/**
 * What the EA call needs on every page, mounted once by the frame: the call shortcut, the
 * palette's call command, the failure toast and joining on open. While the EA needs setup a start
 * opens the EA page, whose setup card says what is missing.
 */
export function EaCallKeeper() {
  const store = useEaCallStore()
  const call = useEaCall()
  const health = useEaHealth().state
  const need = setupNeed(health)
  const active = callActive(call.phase)
  useFailureToast(call)
  const start = () => {
    if (need === null) {
      void store.connect()
    } else {
      navigate('ea')
    }
  }
  const hangUp = () => {
    void store.hangUp()
  }
  useCallShortcut(active ? hangUp : start)
  useCommands([
    {
      id: 'ea.call',
      title: active ? 'End EA call' : 'Start EA call',
      icon: active ? PhoneOff : Phone,
      group: 'General',
      keywords: 'executive assistant voice talk hang up',
      shortcut: CALL_SHORTCUT.label,
      run: active ? hangUp : start,
    },
  ])
  useJoinOnOpen(health.status === 'up' && need === null)
  return null
}
