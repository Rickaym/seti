import { faultLine, RUNTIME_NAMES, type RuntimeFault } from '@seti/shared'
import { Settings2, TriangleAlert } from 'lucide-react'
import { useEffect } from 'react'
import { useRuntimes } from '@/hooks/useRuntimes'
import { createDismissals } from '@/lib/dismissals'
import { openRuntimes, parseHash } from '@/lib/route'
import { toast } from '@/lib/toast'

const dismissed = createDismissals('seti.runtime-notices.dismissed')
const raised = new Set<string>()

const keyOf = (fault: RuntimeFault) => `runtime-notice:${fault.runtime}:${fault.message}`

const onRuntimesPage = () => {
  const route = parseHash()
  return route.section === 'settings' && route.id === 'runtimes'
}

function raise(fault: RuntimeFault): void {
  const key = keyOf(fault)
  raised.add(key)
  toast.error(`${RUNTIME_NAMES[fault.runtime]} cannot start`, {
    id: key,
    description: `${fault.message}. ${fault.fix}`,
    label: 'Runtime',
    icon: TriangleAlert,
    line: faultLine(fault),
    action: {
      label: 'Settings',
      icon: Settings2,
      arms: false,
      onClick: () => {
        dismissed.dismiss([key])
        toast.dismiss(key)
        openRuntimes()
      },
    },
    onDismiss: () => {
      dismissed.dismiss([key])
    },
  })
}

/**
 * Tells this browser once about each runtime that is on but cannot start, as after an upgrade
 * moved its pin: a failure notice that stays until dismissed. Settings, Runtimes needs none.
 */
export function useRuntimeNotices(): void {
  const failing = useRuntimes().data?.failing
  useEffect(() => {
    if (failing === undefined) {
      return
    }
    if (onRuntimesPage()) {
      dismissed.dismiss(failing.map(keyOf))
      return
    }
    const gone = dismissed.get()
    for (const fault of failing) {
      const key = keyOf(fault)
      if (!gone.has(key) && !raised.has(key)) {
        raise(fault)
      }
    }
  }, [failing])
}
