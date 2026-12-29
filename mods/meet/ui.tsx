import { defineMod } from '@seti/mod-api'
import { Video } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import manifest from './seti-mod.json' with { type: 'json' }

interface Session {
  id: string
  name: string
  agent: string | null
  delivery: string | null
  last: string | null
}

export const meetUi = defineMod({
  manifest,
  ui(api) {
    const poll = api.poll<Session[]>('/sessions', 10000)
    const { Page, Section, Button } = api.kit
    api.registerSettingsPage({
      icon: Video,
      keywords: 'Google Meet captions Chrome transcript',
      view: function Meetings() {
        const { data, error } = useSyncExternalStore(poll.subscribe, poll.getSnapshot)
        const [busy, setBusy] = useState(false)
        const [problem, setProblem] = useState('')
        async function stop(id: string) {
          setBusy(true)
          setProblem('')
          try {
            await api.request('DELETE', `/sessions/${encodeURIComponent(id)}`)
            poll.refresh()
          } catch (e) {
            setProblem(e instanceof Error ? e.message : 'Could not stop sharing')
          } finally {
            setBusy(false)
          }
        }
        return (
          <Page
            title="Meet Companion"
            icon={Video}
            description="Share Google Meet captions with one agent from Chrome."
          >
            <Section title="Connected meetings" count={data?.length ?? 0}>
              {(problem !== '' || error !== null) && (
                <p role="alert" className="text-destructive">
                  {problem !== '' ? problem : error}
                </p>
              )}
              {data === undefined && error === null && <p>Checking connections...</p>}
              {data?.length === 0 && (
                <p className="text-ui text-muted-foreground">
                  No open connections. Click the extension in your agent chat and Google Meet, then start sharing with
                  everyone&apos;s permission.
                </p>
              )}
              {data?.map((row) => (
                <div key={row.id} className="flex items-center justify-between gap-3 border-b py-3 text-ui">
                  <div>
                    <strong>{row.agent ?? 'No agent'}</strong> <span className="text-muted-foreground">{row.name}</span>
                    <p className="text-meta text-muted-foreground">
                      {row.delivery === 'now' ? 'Live' : 'On message'} /{' '}
                      {row.last !== null
                        ? `Last captions at ${new Date(row.last).toLocaleString()}`
                        : 'Waiting for captions'}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => void stop(row.id)}>
                    Stop sharing
                  </Button>
                </div>
              ))}
            </Section>
          </Page>
        )
      },
    })
  },
})
