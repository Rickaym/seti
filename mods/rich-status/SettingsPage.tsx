import type { UiModApi } from '@seti/mod-api'
import { CalendarClock, CalendarDays, CalendarPlus, PanelLeft, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { SpotifySource } from './SpotifySource.js'
import { clock } from './format.js'
import type { SourceStatus } from './presence.js'
import { Card, Row, Switch } from './settings-parts.js'
import type { ListeningSource } from './useListening.js'

/** When a source last read, in words. */
const syncedLine = (source: SourceStatus) =>
  source.synced_at === null ? 'not synced yet' : `last synced ${clock(source.synced_at)}`

/** A source's mark and its last sync, in words. */
function sourceLine(source: SourceStatus): string {
  if (source.demo) {
    return source.state === 'off' ? 'Demo data, not connected' : 'Demo data'
  }
  if (source.state === 'off') {
    return 'Not connected'
  }
  if (source.state === 'error') {
    return source.error ?? `${source.label} could not be read`
  }
  const synced = syncedLine(source)
  return source.state === 'ok'
    ? `Connected, ${synced}`
    : `Connected, ${synced}; ${source.error ?? 'not updated lately'}`
}

/** The sources this Seti offers, read again after the user connects or disconnects one. */
function useSources(api: UiModApi) {
  const [sources, setSources] = useState<SourceStatus[] | null>(null)
  const load = useCallback(() => {
    api.request<{ sources: SourceStatus[] }>('GET', '/sources').then(
      (answer) => {
        setSources(answer.sources)
      },
      (e: unknown) => {
        api.kit.fail('Could not read your sources', api.kit.errorText(e))
      },
    )
  }, [api])
  useEffect(load, [load])
  return { sources, load }
}

/** Rich status in Settings: its sources, where it shows, and who sees your day. */
export function RichStatusSettings({ api, music }: { api: UiModApi; music: ListeningSource }) {
  const settings = api.useSettings()
  const { sources, load } = useSources(api)
  const save = (values: Record<string, unknown>) => {
    api.saveSettings(values).then(load, (e: unknown) => {
      api.kit.fail('Could not save the setting', api.kit.errorText(e))
    })
  }
  return (
    <api.kit.Page
      title="Rich status"
      icon={CalendarClock}
      description="What you are doing now, from your calendar and Spotify"
    >
      <Card title="Sources">
        {(sources ?? []).map((source) =>
          source.id === 'spotify' ? (
            <SpotifySource
              key={source.id}
              api={api}
              source={source}
              synced={syncedLine(source)}
              onSignIn={music.refresh}
              onToggle={(on) => {
                save({ spotify: on })
              }}
            />
          ) : (
            <Row
              key={source.id}
              icon={<CalendarDays className="size-3.5" />}
              label={source.label}
              line={sourceLine(source)}
            >
              <Switch
                on={source.state !== 'off'}
                label={source.label}
                onChange={(on) => {
                  save({ [source.id]: on })
                }}
              />
            </Row>
          ),
        )}
        <Row
          icon={<CalendarPlus className="size-3.5" />}
          label="Google Calendar"
          line="Arrives in a later version"
          quiet
        />
      </Card>
      <Card title="Where it shows">
        <Row
          icon={<PanelLeft className="size-3.5" />}
          label="Sidebar card"
          line="Above the EA on a wide screen; a phone has Today under More"
        >
          <Switch
            on={settings?.card !== false}
            label="Sidebar card"
            onChange={(on) => {
              save({ card: on })
            }}
          />
        </Row>
      </Card>
      <p className="flex items-start gap-2 text-meta text-muted-foreground">
        <ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Nothing about your day or your music is shared with agents or the EA. Titles, people, places and tracks show
        only to you and are never kept in Seti's storage or logs.
      </p>
    </api.kit.Page>
  )
}
