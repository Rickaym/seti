import type { ModKit, UiModApi } from '@seti/mod-api'
import { CalendarClock, Music } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { DayView } from './DayView.js'
import { clock, elapsed, factOf, minutes, minutesUntil, shownState, stateLine, type Shown } from './format.js'
import { KIND_ICON } from './icons.js'
import { listeningLine } from './music-format.js'
import { ListeningBody } from './music.js'
import { CallLink, KindTile, TileWithPeople } from './parts.js'
import type { PresenceItem } from './presence.js'
import { useListening, type ListeningSource } from './useListening.js'
import { useNow, usePresence, type PresenceSource } from './usePresence.js'

const TITLE_TRACK = 'rich-status.title'

/** The state line's time: the live one, or when the source last worked while it is stale. */
const timeOf = (asOf: string | null, live: string) => (asOf === null ? live : `as of ${clock(asOf)}`)

/** When the source last worked while it is stale, for a state line with no time of its own. */
const asOfLine = (asOf: string | null) => (asOf === null ? null : `as of ${clock(asOf)}`)

/** A meeting on now: how long it has run, or how soon it ends once that is near. */
function meetingTime(item: PresenceItem, now: number): string {
  const fact = factOf(item, now)
  return fact?.startsWith('Ends') === true ? fact.toLowerCase() : elapsed(item.started, now)
}

interface RowProps {
  kit: ModKit
  item: PresenceItem
  /** The small line above the title: the state and its time. */
  state: ReactNode
  /** A Join link at the row's end, when the state offers one. */
  join: boolean
  onOpen: () => void
}

/**
 * One row for an event: the tile with who is on it, the state line over the title, and Join in
 * line at its end, so the card is no taller than the tile and its two lines.
 */
function EventRow({ kit, item, state, join, onOpen }: RowProps) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <TileWithPeople
        kit={kit}
        kind={item.kind}
        join={item.join}
        initials={item.initials}
        people={item.people}
        onOpen={onOpen}
      />
      <div className="min-w-0 flex-1">
        {state}
        <kit.ChangingText text={item.title} track={TITLE_TRACK} className="text-ui font-medium text-foreground" />
      </div>
      {join && (
        <span className="pointer-events-auto shrink-0">
          <CallLink kit={kit} href={item.join} label="Join" />
        </span>
      )}
    </div>
  )
}

/** The state line: a dot for a meeting on now, the words, and the time after a middle dot. */
function StateLine({ label, time, loud }: { label: string; time: string | null; loud: boolean }) {
  return (
    <p
      className={
        loud
          ? 'flex min-w-0 items-center gap-1.5 text-meta text-attention'
          : 'flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground'
      }
    >
      {loud && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />}
      <span className="truncate">
        <span className="font-medium">{label}</span>
        {time === null ? null : <span className="tabular-nums">{` \u00b7 ${time}`}</span>}
      </span>
    </p>
  )
}

interface BodyProps {
  kit: ModKit
  state: Shown
  now: number
  onOpen: () => void
}

/** Focus and away fit one row: the small tile, what it is, and until when. */
function OneRow({ kit, item, label }: { kit: ModKit; item: PresenceItem; label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <KindTile kit={kit} kind={item.kind} small />
      <kit.ChangingText text={label} track={TITLE_TRACK} className="text-ui font-medium text-foreground" />
      <span className="ml-auto shrink-0 text-meta text-muted-foreground">until {clock(item.ends)}</span>
    </div>
  )
}

function CardBody({ kit, state, now, onOpen }: BodyProps) {
  if (state.kind === 'listening') {
    return <ListeningBody kit={kit} heard={state.heard} now={now} />
  }
  const { item, asOf } = state
  const row = (label: string, time: string | null, loud: boolean, join: boolean) => (
    <EventRow
      kit={kit}
      item={item}
      state={
        <StateLine
          label={label}
          time={time === null ? asOfLine(asOf) : timeOf(asOf, time)}
          loud={loud && asOf === null}
        />
      }
      join={join}
      onOpen={onOpen}
    />
  )
  switch (state.kind) {
    case 'meeting':
      return row(item.kind === 'call' ? 'On a call' : 'In a meeting', meetingTime(item, now), true, false)
    case 'calendar':
      return row('On your calendar now', null, false, true)
    case 'next':
      return row('Next up', `in ${minutes(minutesUntil(item.started, now))}`, false, true)
    case 'focus':
      return <OneRow kit={kit} item={item} label="Focus block" />
    case 'away':
      return <OneRow kit={kit} item={item} label="Away" />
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
  if (state.kind === 'next' || state.kind === 'calendar') {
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
      <div className="relative flex min-w-0 flex-col">
        <kit.Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`${lineOf(state, now)}. Open your day`}
            className="absolute -inset-x-2.5 -inset-y-2 rounded-lg hover:bg-accent/50 focus-ring"
          />
        </kit.Popover.Trigger>
        <div
          className={kit.cn('pointer-events-none relative flex min-w-0 flex-col', state.asOf !== null && 'opacity-60')}
        >
          <CardBody
            kit={kit}
            state={state}
            now={now}
            onOpen={() => {
              setOpen(true)
            }}
          />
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
