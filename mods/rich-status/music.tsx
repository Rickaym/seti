import type { ModKit } from '@seti/mod-api'
import { Music, Pause, Podcast } from 'lucide-react'
import type { ReactNode } from 'react'
import { playTime } from './music-format.js'
import { progressAt, type Heard } from './useListening.js'

const TITLE_TRACK = 'rich-status.title'

/** The cover drawn by Seti, since it loads nothing from outside: a note, or a podcast's mark. */
function MusicTile({ heard, small = false }: { heard: Heard; small?: boolean }) {
  const Icon = heard.listening.kind === 'episode' ? Podcast : Music
  return (
    <span
      aria-hidden
      className={
        small
          ? 'flex size-7 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground'
          : 'flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground'
      }
    >
      <Icon className={small ? 'size-3.5' : 'size-4'} />
    </span>
  )
}

/** A thin bar of how far in it is, moved on each second by this browser's clock while it plays. */
function ProgressBar({ heard, now }: { heard: Heard; now: number }) {
  const { duration_ms: duration } = heard.listening
  if (duration <= 0) {
    return null
  }
  const at = progressAt(heard, now)
  const share = Math.min(100, Math.max(0, (at / duration) * 100))
  return (
    <div
      role="progressbar"
      aria-label="Played"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration / 1000)}
      aria-valuenow={Math.round(at / 1000)}
      aria-valuetext={`${playTime(at)} of ${playTime(duration)}`}
      className="h-1 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full rounded-full bg-muted-foreground" style={{ width: `${share.toFixed(2)}%` }} />
    </div>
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
  const { playing, duration_ms: duration } = heard.listening
  const at = progressAt(heard, now)
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
      {playing ? <Music className="size-3.5" /> : <Pause className="size-3.5" />}
      <span className="font-medium">{playing ? 'Listening' : 'Paused'}</span>
      {duration > 0 && (
        <span className="ml-auto shrink-0 tabular-nums">
          {playTime(at)} / {playTime(duration)}
        </span>
      )}
    </div>
  )
}

/**
 * The card's Listening state in one row: the drawn tile, a line with Listening or Paused and the
 * artist or show over the title, and the bar under them.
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
      <ProgressBar heard={heard} now={now} />
    </div>
  )
}

/** What plays, as the panel and Today show it beside the day. */
export function ListeningBox({ kit, heard, now }: { kit: ModKit; heard: Heard; now: number }) {
  return (
    <section aria-label="Listening" className="flex flex-col gap-2 rounded-lg border border-border p-2.5">
      <Kicker heard={heard} now={now} />
      <div className="flex min-w-0 items-center gap-2.5">
        <MusicTile heard={heard} small />
        <Lines kit={kit} heard={heard} place="box" />
      </div>
      <ProgressBar heard={heard} now={now} />
    </section>
  )
}
