import type { EaContext } from '@seti/shared'
import { RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { Button } from '@/components/ui/button'
import { SettingRow, SettingsCard } from '@/panels/settings/layout'

type Loaded = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ok'; context: EaContext }

/** The live context the EA reads before each message; the Search card shows its search index. */
export function LiveContextCard() {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [round, setRound] = useState(0)

  useEffect(() => {
    let live = true
    apiGet<EaContext>('/ea/context').then(
      (context) => {
        if (live) {
          setLoaded({ status: 'ok', context })
        }
      },
      (e: unknown) => {
        if (live) {
          setLoaded({ status: 'error', message: errorText(e) })
        }
      },
    )
    return () => {
      live = false
    }
  }, [round])

  const refresh = (
    <Button
      variant="outline"
      size="xs"
      onClick={() => {
        setRound((n) => n + 1)
      }}
    >
      <RefreshCw />
      Refresh
    </Button>
  )
  return (
    <SettingsCard fold title="EA context" actions={refresh}>
      <p className="border-b border-border px-3 py-2 text-muted-foreground">
        Before each message the EA reads this snapshot, so status questions need no tool call. Asked what an agent
        decided or found, it also searches the index of what agents and PRs said, which the Search card describes.
      </p>
      {loaded.status === 'loading' && <CardNote>Loading...</CardNote>}
      {loaded.status === 'error' && <p className="px-3 py-2 text-destructive">{loaded.message}</p>}
      {loaded.status === 'ok' && (
        <>
          <SettingRow label="Snapshot" description="Rebuilt as agents and PRs change." stack>
            <span>
              {String(loaded.context.tokens)} tokens, as of {new Date(loaded.context.as_of).toLocaleTimeString()}
            </span>
          </SettingRow>
          <pre
            aria-label="Live context"
            className="max-h-96 overflow-auto px-3 py-2 font-mono text-meta leading-relaxed whitespace-pre-wrap"
          >
            {loaded.context.text}
          </pre>
        </>
      )}
    </SettingsCard>
  )
}
