import { Toaster } from '@/components/ui/sonner'
import { useCoarsePointer } from '@/hooks/useMedia'
import { useTyping } from '@/hooks/useTypingMode'
import { useNoticeHeight } from '@/lib/notice-height'

/** Clears the status bar, which on touch screens is a 44px row above the home indicator. */
const touchBottom = (above: number) => `calc(env(safe-area-inset-bottom) + 3.5rem + ${String(above)}px)`

/** Clears the desktop status bar. */
const DESKTOP_BOTTOM = 36

/**
 * Toasts move to the top while a phone keyboard is up, clear of it and of the reply box, and
 * otherwise stack above the request notifications.
 */
export function ShellToaster() {
  const typing = useTyping()
  const notices = useNoticeHeight()
  const above = notices === 0 ? 0 : notices + 8
  const bottom = useCoarsePointer() ? touchBottom(above) : DESKTOP_BOTTOM + above
  return (
    <Toaster
      richColors
      closeButton
      position={typing ? 'top-center' : 'bottom-right'}
      offset={{ bottom, right: 'max(16px, env(safe-area-inset-right))' }}
      mobileOffset={{ top: 'max(16px, env(safe-area-inset-top))', bottom }}
    />
  )
}
