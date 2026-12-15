import type { ModKit, UiModApi } from '@seti/mod-api'
import { CalendarClock, Music } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { DayView } from './DayView.js'
import {
  clock,
  elapsed,
  factOf,
  minutes,
  minutesUntil,
  range,
  shownState,
  stateLine,
  untilLine,
  type Shown,
} from './format.js'
import { KIND_ICON } from './icons.js'
import { listeningLine } from './music-format.js'
import { ListeningBody } from './music.js'
import { Avatars, CallLink, KindTile } from './parts.js'
import type { PresenceItem } from './presence.js'
import { useListening, type ListeningSource } from './useListening.js'
import { useNow, usePresence, type PresenceSource } from './usePresence.js'

const TITLE_TRACK = 'rich-status.title'

/** The small line atop the card: what the state is, and a time at the right. */
function Kicker({
  icon,
  label,
  right,
  attention,
}: {
  icon: ReactNode
  label: string
  right: string
  attention: boolean
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-meta">
      <span className={attention ? 'flex items-center text-attention' : 'flex items-center text-muted-foreground'}>
        {icon}
      </span>
      <span className={attention ? 'font-medium text-attention' : 'font-medium text-muted-foreground'}>{label}</span>
      <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{right}</span>
    </div>
  )
}

/** The icon tile, the title written in when it changes, and one detail line. */
function Headline({ kit, item, line }: { kit: ModKit; item: PresenceItem; line: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <KindTile kind={item.kind} />
      <div className="min-w-0 flex-1">
        <kit.ChangingText text={item.title} track={TITLE_TRACK} className="text-ui font-medium text-foreground" />
        <p className="truncate text-meta text-muted-foreground">{line}</p>
      </div>
    </div>
  )
}

/** The kicker's time: the live one, or when the source last worked while it is stale. */
const kickerTime = (asOf: string | null, live: string) => (asOf === null ? live : `as of ${clock(asOf)}`)

interface StateProps {
  kit: ModKit
  item: PresenceItem
  now: number
  asOf: string | null
}

function Meeting({ kit, item, now, asOf }: StateProps) {
  const fact = factOf(item, now)
  return (
    <>
      <Kicker
        icon={<span className="size-1.5 rounded-full bg-current" />}
        label={item.kind === 'call' ? 'On a call' : 'In a meeting'}
        right={kickerTime(asOf, elapsed(item.started, now))}
        attention
      />
      <Headline kit={kit} item={item} line={untilLine(item)} />
      {(item.people > 0 || fact !== null) && (
        <div className="flex min-w-0 items-center gap-2">
          <Avatars initials={item.initials} people={item.people} />
          {fact !== null && (
            <span className="ml-auto shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-meta text-muted-foreground">
              {fact}
            </span>
          )}
        </div>
      )}
    </>
  )
}

function NextUp({ kit, item, now, asOf }: StateProps) {
  return (
    <>
      <Kicker
        icon={<CalendarClock className="size-3.5" />}
        label="Next up"
        right={kickerTime(asOf, `in ${minutes(minutesUntil(item.started, now))}`)}
        attention={false}
      />
      <Headline kit={kit} item={item} line={range(item)} />
      {(item.join !== null || item.people > 0) && (
        <div className="flex min-w-0 items-center gap-2">
          <span className="pointer-events-auto">
            <CallLink kit={kit} href={item.join} label="Join" />
          </span>
          <span className="ml-auto">
            <Avatars initials={item.initials} people={item.people} />
          </span>
        </div>
      )}
    </>
  )
}

/** Focus and away fit one row: the small tile, what it is, and until when. */
function OneRow({ kit, item, label }: { kit: ModKit; item: PresenceItem; label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <KindTile kind={item.kind} small />
      <kit.ChangingText text={label} track={TITLE_TRACK} className="text-ui font-medium text-foreground" />
      <span className="ml-auto shrink-0 text-meta text-muted-foreground">until {clock(item.ends)}</span>
    </div>
  )
}

function CardBody({ kit, state, now }: { kit: ModKit; state: Shown; now: number }) {
  switch (state.kind) {
    case 'listening':
      return <ListeningBody kit={kit} heard={state.heard} now={now} />
    case 'meeting':
      return <Meeting kit={kit} item={state.item} now={now} asOf={state.asOf} />
    case 'next':
      return <NextUp kit={kit} item={state.item} now={now} asOf={state.asOf} />
    case 'focus':
      return <OneRow kit={kit} item={state.item} label="Focus block" />
    case 'away':
      return <OneRow kit={kit} item={state.item} label="Away" />
  }
}

interface CardProps {
  api: UiModApi
  source: PresenceSource
  music: ListeningSource
}

/** A shown state in one line, for the card's label and the rail's tooltip. */
const lineOf = (state: Shown, now: number) =>
  state.kind === 'listening' ? listeningLine(state.heard) : stateLine(state, now)

/** The rail's icon of a shown state; a meeting on now in the attention colour. */
function MarkIcon({ state }: { state: Shown }) {
  const loud = state.kind === 'meeting' && state.asOf === null
  const className = loud ? 'size-4 text-attention' : 'size-4 text-muted-foreground'
  if (state.kind === 'listening') {
    return <Music className={className} />
  }
  if (state.kind === 'next') {
    return <CalendarClock className={className} />
  }
  const Icon = KIND_ICON[state.item.kind]
  return <Icon className={className} />
}

/** The card above the EA: one state at a time, the whole card opening your day beside it. */
export function StatusCard({ api, source, music }: CardProps) {
  const { kit } = api
  const now = useNow(1000)
  const settings = api.useSettings()
  const { presence, poll } = usePresence(source, now, settings)
  const heard = useListening(music, settings)
  const [open, setOpen] = useState(false)
  const state = shownState(presence, heard, now)
  if (settings?.card === false || presence === undefined || state === null) {
    return null
  }
  return (
    <kit.Popover.Root open={open} onOpenChange={setOpen}>
      <div className="relative flex min-w-0 flex-col gap-2">
        <kit.Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`${lineOf(state, now)}. Open your day`}
            className="absolute -inset-x-2.5 -inset-y-2 rounded-lg hover:bg-accent/50 focus-ring"
          />
        </kit.Popover.Trigger>
        <div
          className={kit.cn(
            'pointer-events-none relative flex min-w-0 flex-col gap-2',
            state.asOf !== null && 'opacity-60',
          )}
        >
          <CardBody kit={kit} state={state} now={now} />
        </div>
      </div>
      <kit.Popover.Content side="right" align="end" className="w-88 rounded-xl p-3">
        <DayView api={api} presence={presence} heard={heard} now={now} refresh={poll.refresh} place="panel" />
      </kit.Popover.Content>
    </kit.Popover.Root>
  )
}

/** The card's form in the collapsed rail: one icon, saying the kicker and title in its tooltip. */
export function StatusMark({ api, source, music }: CardProps) {
  const now = useNow(30_000)
  const settings = api.useSettings()
  const { presence } = usePresence(source, now, settings)
  const state = shownState(presence, useListening(music, settings), now)
  if (settings?.card === false || state === null) {
    return null
  }
  const line = lineOf(state, now)
  return (
    <api.kit.Hint text={line}>
      <span role="img" aria-label={line} className="flex size-8 items-center justify-center rounded-lg">
        <MarkIcon state={state} />
      </span>
    </api.kit.Hint>
  )
}
