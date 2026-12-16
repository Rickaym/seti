import type { ModKit, UiModApi } from '@seti/mod-api'
import { CalendarClock, CalendarDays, CalendarPlus, PanelLeft, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { SelfRow } from './SelfRow.js'
import { SpotifySource } from './SpotifySource.js'
import type { SourceStatus } from './presence.js'
import { RowCells, SwitchRow } from './settings-parts.js'
import { sourceState, syncedLine } from './source-state.js'
import type { ListeningSource } from './useListening.js'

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

/** A calendar source's row: its switch, and why it cannot be read under it. */
function WisprRow({ kit, source, onToggle }: { kit: ModKit; source: SourceStatus; onToggle: (on: boolean) => void }) {
  const state = sourceState(source)
  return (
    <SwitchRow
      kit={kit}
      icon={<CalendarDays aria-hidden className="size-4 text-muted-foreground" />}
      name={source.label}
      status={state.status}
      line={state.line}
      on={source.state !== 'off'}
      onChange={onToggle}
      notes={state.error === null ? undefined : <kit.RowNote error={state.error} />}
    />
  )
}

/** Rich status in Settings: its sources, where it shows, and who sees your day. */
export function RichStatusSettings({
  api,
  music,
  onSelf,
}: {
  api: UiModApi
  music: ListeningSource
  /** Reads the day again after a pick, so the card follows it at once. */
  onSelf: () => void
}) {
  const { kit } = api
  const settings = api.useSettings()
  const { sources, load } = useSources(api)
  const save = (values: Record<string, unknown>) => {
    api.saveSettings(values).then(load, (e: unknown) => {
      api.kit.fail('Could not save the setting', api.kit.errorText(e))
    })
  }
  const calendarOn = (sources ?? []).some((source) => source.id !== 'spotify' && source.state !== 'off')
  return (
    <api.kit.Page
      title="Rich status"
      icon={CalendarClock}
      description="What you are doing now, from your calendar and Spotify"
    >
      <kit.Section title="Sources" count={sources?.length ?? 0}>
        <ul>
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
              <WisprRow
                key={source.id}
                kit={kit}
                source={source}
                onToggle={(on) => {
                  save({ [source.id]: on })
                }}
              />
            ),
          )}
          {calendarOn && <SelfRow api={api} onDone={onSelf} />}
          <kit.ListRow
            open={null}
            cells={
              <RowCells
                kit={kit}
                icon={<CalendarPlus aria-hidden className="size-4 text-muted-foreground" />}
                name="Google Calendar"
                status={null}
                line="Arrives in a later version"
              />
            }
          />
        </ul>
      </kit.Section>
      <kit.Section title="Where it shows" count={1}>
        <ul>
          <SwitchRow
            kit={kit}
            icon={<PanelLeft aria-hidden className="size-4 text-muted-foreground" />}
            name="Sidebar card"
            status={null}
            line="Above the EA on a wide screen; a phone has Today under More"
            on={settings?.card !== false}
            onChange={(on) => {
              save({ card: on })
            }}
          />
        </ul>
      </kit.Section>
      <p className="flex items-start gap-2 text-meta text-muted-foreground">
        <ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Nothing about your day or your music is shared with agents or the EA. Titles, people, places and tracks show
        only to you and are never kept in Seti's storage or logs.
      </p>
    </api.kit.Page>
  )
}
