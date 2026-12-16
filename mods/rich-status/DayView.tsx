import type { ModKit, UiModApi } from '@seti/mod-api'
import { DoorOpen, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { cardState, clock, liveAt, stateLine, untilLine } from './format.js'
import { serviceName } from './join.js'
import { ListeningBox } from './music.js'
import { Avatars, CallLink, KindTile } from './parts.js'
import type { Presence, PresenceItem, SourceStatus } from './presence.js'
import type { Heard } from './useListening.js'

/** Where the day shows: the panel beside the card, or the Today page with touch-sized targets. */
type Place = 'panel' | 'page'

const SETTINGS = '#settings/rich-status.settings'

/** The link Open shows on a phone, naming the service: Open in Meet, Open in Zoom. */
function openLabel(item: PresenceItem): string {
  const name = serviceName(item.join)
  return name === null ? 'Open' : `Open in ${name.replace(/^Google /, '').replace(/^Microsoft /, '')}`
}

function LeftButton({ api, item, refresh, place }: DayProps & { item: PresenceItem }) {
  const [busy, setBusy] = useState(false)
  const leave = () => {
    setBusy(true)
    api.request('POST', '/left', { id: item.id }).then(refresh, (e: unknown) => {
      api.kit.fail('Could not hide the meeting', api.kit.errorText(e))
      setBusy(false)
    })
  }
  return (
    <api.kit.Hint text="Hides this meeting from your status until it ends">
      <api.kit.Button
        variant="ghost"
        size={place === 'page' ? 'sm' : 'xs'}
        className={place === 'page' ? 'h-11 rounded-md' : 'rounded-md'}
        disabled={busy}
        onClick={leave}
      >
        <DoorOpen />I left
      </api.kit.Button>
    </api.kit.Hint>
  )
}

/** The meeting on now: what it is, who is in it, its call and I left. */
function NowBox(props: DayProps & { item: PresenceItem }) {
  const { api, item, place } = props
  const talks = item.kind === 'meeting' || item.kind === 'call'
  return (
    <section aria-label="Now" className="flex flex-col gap-2 rounded-lg border border-border p-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <KindTile kit={api.kit} kind={item.kind} join={item.join} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-ui font-medium">{item.title}</p>
          <p className="truncate text-meta text-muted-foreground">{untilLine(item)}</p>
        </div>
      </div>
      {place === 'page' ? (
        <CallLink kit={api.kit} href={item.join} label={openLabel(item)} className="h-11 w-full text-ui" />
      ) : null}
      {(talks || item.people > 0) && (
        <div className="flex min-w-0 items-center gap-2">
          <Avatars initials={item.initials} people={item.people} />
          <span className="ml-auto flex items-center gap-1">
            {talks && <LeftButton {...props} item={item} />}
            {place === 'panel' && <CallLink kit={api.kit} href={item.join} label="Open" />}
          </span>
        </div>
      )}
    </section>
  )
}

/** Where it happens, and the user's answer when it is not a yes, as an agenda row's second line. */
function detailOf(item: PresenceItem): string | null {
  const answer = { declined: 'Declined', needs_action: 'Not answered' } as const
  const note = item.response === 'declined' || item.response === 'needs_action' ? answer[item.response] : null
  const parts = [item.detail, note].filter((part): part is string => part !== null)
  return parts.length === 0 ? null : parts.join(', ')
}

function AgendaRow({
  kit,
  item,
  live,
  place,
}: {
  kit: ModKit
  item: PresenceItem
  live: ReturnType<typeof liveAt>
  place: Place
}) {
  const current = live.now?.id === item.id
  const next = live.next?.id === item.id
  return (
    <li
      aria-current={current ? 'true' : undefined}
      className={kit.cn(
        'flex min-w-0 items-center gap-2.5 rounded-md px-1.5 py-1',
        place === 'page' && 'min-h-11',
        current && 'bg-muted',
      )}
    >
      <span className="w-16 shrink-0 text-meta text-muted-foreground tabular-nums">{clock(item.started)}</span>
      <KindTile kit={kit} kind={item.kind} join={item.join} small />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui">{item.title}</span>
        {detailOf(item) !== null && (
          <span className="block truncate text-meta text-muted-foreground">{detailOf(item)}</span>
        )}
      </span>
      {current && <Avatars initials={item.initials.slice(0, 2)} people={item.people} />}
      {next && (
        <CallLink kit={kit} href={item.join} label="Join" className={place === 'page' ? 'h-11 text-ui' : undefined} />
      )}
    </li>
  )
}

/** What a stale, failing or made-up source says under the agenda, in plain words. */
function sourceNote(source: SourceStatus): string {
  if (source.demo) {
    return `${source.label}: Demo data`
  }
  if (source.state === 'error') {
    return source.error ?? `${source.label} could not be read`
  }
  const synced = source.synced_at === null ? 'never' : clock(source.synced_at)
  return `${source.label}: last synced ${synced}. ${source.error ?? 'Not updated lately.'}`
}

/** A quiet line for a source that is stale, failing or made up; nothing while every source works. */
function SourceLines({ sources }: { sources: readonly SourceStatus[] }) {
  const off = sources.filter((source) => source.demo || source.state === 'stale' || source.state === 'error')
  return off.map((source) => (
    <p key={source.id} className="text-meta text-muted-foreground">
      {sourceNote(source)}
    </p>
  ))
}

interface DayProps {
  api: UiModApi
  presence: Presence
  /** What plays, while the Spotify switch is on and something plays or rests. */
  heard: Heard | null
  now: number
  refresh: () => void
  place: Place
}

/** Your day: the status line, the meeting on now, today's agenda and who sees it. */
export function DayView(props: DayProps) {
  const { api, presence, heard, now, place } = props
  const state = cardState(presence, now)
  const live = liveAt(presence, now)
  const connected = presence.sources.length > 0
  const busy = state === null ? 'Nothing on now' : stateLine(state, now)
  const statusLine = connected || heard !== null ? busy : 'Not connected'
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-ui font-medium">{statusLine}</p>
      {live.now !== null && <NowBox {...props} item={live.now} />}
      {heard !== null && <ListeningBox kit={api.kit} heard={heard} now={now} />}
      {connected ? (
        <section aria-label="Today's agenda" className="flex flex-col gap-1">
          <h3 className="text-meta font-medium text-muted-foreground">Agenda</h3>
          {presence.agenda.length === 0 ? (
            <p className="text-meta text-muted-foreground">Nothing else today.</p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {presence.agenda.map((item) => (
                <AgendaRow key={item.id} kit={api.kit} item={item} live={live} place={place} />
              ))}
            </ul>
          )}
          <SourceLines sources={presence.sources} />
        </section>
      ) : (
        <p className="text-meta text-muted-foreground">
          No calendar is on. Turn on Wispr Flow in Settings to see your meetings here.
        </p>
      )}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-2 text-meta text-muted-foreground">
        Agents and the EA see nothing about your day or what you listen to.
        <a href={SETTINGS} className={settingsLink(place)}>
          <Settings2 className="size-3.5" />
          Settings
        </a>
      </p>
    </div>
  )
}

const settingsLink = (place: Place) =>
  place === 'page'
    ? 'inline-flex min-h-11 items-center gap-1 rounded-md text-foreground underline-offset-2 hover:underline focus-ring'
    : 'inline-flex items-center gap-1 rounded-md text-foreground underline-offset-2 hover:underline focus-ring'
