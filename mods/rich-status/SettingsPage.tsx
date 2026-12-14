import type { UiModApi } from '@seti/mod-api'
import { CalendarClock, CalendarDays, CalendarPlus, PanelLeft, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { clock } from './format.js'
import type { SourceStatus } from './presence.js'

/** An on/off switch at a settings row's right, as Seti's own rows have. */
function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => {
        onChange(!on)
      }}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors after:absolute after:-inset-x-3 after:-inset-y-2 pointer-coarse:after:-inset-y-4 focus-ring motion-reduce:transition-none ${on ? 'bg-primary' : 'bg-input'}`}
    >
      <span
        className={`size-4 rounded-full bg-background shadow-sm transition-transform motion-reduce:transition-none ${on ? 'translate-x-4' : 'translate-x-0'}`}
      />
    </button>
  )
}

function Row({
  icon,
  label,
  line,
  quiet = false,
  children,
}: {
  icon: ReactNode
  label: string
  line: string
  quiet?: boolean
  children?: ReactNode
}) {
  return (
    <div className={`flex min-h-11 min-w-0 items-center gap-3 py-2 ${quiet ? 'text-muted-foreground' : ''}`}>
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-ui font-medium">{label}</p>
        <p className="text-meta text-muted-foreground">{line}</p>
      </div>
      {children}
    </div>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col rounded-lg border border-border bg-card px-3 py-1">
      <h3 className="pt-2 text-meta font-medium text-muted-foreground">{title}</h3>
      <div className="flex flex-col divide-y divide-border">{children}</div>
    </section>
  )
}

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
  const synced = source.synced_at === null ? 'not synced yet' : `last synced ${clock(source.synced_at)}`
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
export function RichStatusSettings({ api }: { api: UiModApi }) {
  const settings = api.useSettings()
  const { sources, load } = useSources(api)
  const save = (values: Record<string, unknown>) => {
    api.saveSettings(values).then(load, (e: unknown) => {
      api.kit.fail('Could not save the setting', api.kit.errorText(e))
    })
  }
  return (
    <api.kit.Page title="Rich status" icon={CalendarClock} description="What you are doing now, from your calendar">
      <Card title="Sources">
        {(sources ?? []).map((source) => (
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
        ))}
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
        Nothing about your day is shared with agents or the EA. Titles, people and places show only to you and are never
        kept in Seti's storage or logs.
      </p>
    </api.kit.Page>
  )
}
