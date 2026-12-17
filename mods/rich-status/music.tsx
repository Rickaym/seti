import type { ModKit } from '@seti/mod-api'
import { Music, Pause, Podcast } from 'lucide-react'
import type { ReactNode } from 'react'
import { playTime } from './music-format.js'
import { progressAt, type Heard } from './useListening.js'

const TITLE_TRACK = 'rich-status.title'

/** The cover Seti fetched, or a drawn tile until it loads or when there is none. */
function MusicTile({ heard }: { heard: Heard }) {
  const shape = 'size-10 rounded-lg'
  if (heard.cover !== null) {
    return (
      <img
        src={heard.cover}
        alt=""
        aria-hidden
        draggable={false}
        data-slot="cover"
        className={`${shape} shrink-0 bg-secondary object-cover`}
      />
    )
  }
  const Icon = heard.listening.kind === 'episode' ? Podcast : Music
  return (
    <span
      aria-hidden
      data-slot="cover-placeholder"
      className={`${shape} flex shrink-0 items-center justify-center bg-secondary text-secondary-foreground`}
    >
      <Icon className="size-4" />
    </span>
  )
}

/**
 * A thin bar of how far in it is, moved on each second by this browser's clock while it plays and
 * gliding between seconds unless the user asks for less motion; a new item starts a new bar.
 */
function ProgressBar({ heard, now }: { heard: Heard; now: number }) {
  const { duration_ms: duration } = heard.listening
  if (duration <= 0) {
    return null
  }
  const at = progressAt(heard, now)
  const share = Math.min(100, Math.max(0, (at / duration) * 100))
  return (
    <div
      key={`${heard.listening.title}/${heard.listening.by}`}
      role="progressbar"
      aria-label="Played"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration / 1000)}
      aria-valuenow={Math.round(at / 1000)}
      aria-valuetext={`${playTime(at)} of ${playTime(duration)}`}
      className="h-1 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className="h-full rounded-full bg-muted-foreground transition-[width] duration-1000 ease-linear motion-reduce:transition-none"
        style={{ width: `${share.toFixed(2)}%` }}
      />
    </div>
  )
}

/** The time played of the whole, as 1:07 / 3:45. */
function PlayTime({ heard, now }: { heard: Heard; now: number }) {
  const { duration_ms: duration } = heard.listening
  if (duration <= 0) {
    return null
  }
  return (
    <span data-slot="play-time" className="shrink-0 text-meta text-muted-foreground tabular-nums">
      {playTime(progressAt(heard, now))} / {playTime(duration)}
    </span>
  )
}

/** The title, written in when it changes, and the artist or show under it. */
function Lines({ kit, heard, place }: { kit: ModKit; heard: Heard; place: 'card' | 'box' }) {
  const { title, by } = heard.listening
  return (
    <div className="min-w-0 flex-1">
      {place === 'card' ? (
        <kit.ChangingText text={title} track={TITLE_TRACK} className="text-ui font-medium text-foreground" />
      ) : (
        <p className="truncate text-ui font-medium">{title}</p>
      )}
      {by !== '' && <p className="truncate text-meta text-muted-foreground">{by}</p>}
    </div>
  )
}

/** The kicker: Listening or Paused, and the time played of the whole. */
function Kicker({ heard, now }: { heard: Heard; now: number }): ReactNode {
  const { playing } = heard.listening
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
      {playing ? <Music className="size-3.5" /> : <Pause className="size-3.5" />}
      <span className="font-medium">{playing ? 'Listening' : 'Paused'}</span>
      <span className="ml-auto">
        <PlayTime heard={heard} now={now} />
      </span>
    </div>
  )
}

/**
 * The card's Listening state: the cover, a line with Listening or Paused and the artist or show
 * over the title, and under them the bar with the time played of the whole.
 */
export function ListeningBody({ kit, heard, now }: { kit: ModKit; heard: Heard; now: number }) {
  const { playing, by, title } = heard.listening
  const label = playing ? 'Listening' : 'Paused'
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <MusicTile heard={heard} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-meta text-muted-foreground">
            <span className="font-medium">{label}</span>
            {by === '' ? null : ` \u00b7 ${by}`}
          </p>
          <kit.ChangingText text={title} track={TITLE_TRACK} className="text-ui font-medium text-foreground" />
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <ProgressBar heard={heard} now={now} />
        </div>
        <PlayTime heard={heard} now={now} />
      </div>
    </div>
  )
}

/** What plays, as the panel and Today show it beside the day. */
export function ListeningBox({ kit, heard, now }: { kit: ModKit; heard: Heard; now: number }) {
  return (
    <section aria-label="Listening" className="flex flex-col gap-2 rounded-lg border border-border p-2.5">
      <Kicker heard={heard} now={now} />
      <div className="flex min-w-0 items-center gap-2.5">
        <MusicTile heard={heard} />
        <Lines kit={kit} heard={heard} place="box" />
      </div>
      <ProgressBar heard={heard} now={now} />
    </section>
  )
}
