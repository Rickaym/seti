import { Moon } from 'lucide-react'
import { ToggleButton } from '@/components/ToggleButton'
import { useNightly } from './useDreams'

function nightlyHint(nightly: { enabled: boolean; on: boolean } | null): string {
  if (nightly?.on === false) {
    return 'Left out of nightly dreams; switch on to include it'
  }
  return nightly?.enabled === true
    ? 'Dreams each night it has something new; switch off to leave it out'
    : 'Dreams each night once Dreaming is on in Settings, Lifecycle'
}

/** The agent's nightly Dreaming switch; what dreams did is in the Dreams log, for every agent. */
export function DreamActions({ taskId, open }: { taskId: string; open: boolean }) {
  const { nightly, switchTo } = useNightly(taskId, open)
  return (
    <div role="group" aria-label="Dreams" className="grid gap-1 border-b border-border pb-2">
      <div className="flex gap-2">
        <ToggleButton
          pressed={nightly?.on === true}
          disabled={nightly === null}
          onPressedChange={switchTo}
          icon={Moon}
          label="Nightly"
          hint={nightlyHint(nightly)}
        />
      </div>
      <p className="text-2xs text-muted-foreground">
        Tidies its memory, unused subscriptions and workspace each night; each change can be undone in Dreams
      </p>
    </div>
  )
}
