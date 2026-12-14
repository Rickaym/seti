import type { ModKit } from '@seti/mod-api'
import { ExternalLink, Video } from 'lucide-react'
import { KIND_ICON } from './icons.js'
import { joinLink } from './join.js'
import type { PresenceKind } from './presence.js'

/** A rounded tile with the event's icon: 40 px on the card, 28 px on an agenda row. */
export function KindTile({ kind, small = false }: { kind: PresenceKind; small?: boolean }) {
  const Icon = KIND_ICON[kind]
  return (
    <span
      aria-hidden
      className={
        small
          ? 'flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground'
          : 'flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground'
      }
    >
      <Icon className={small ? 'size-3.5' : 'size-4'} />
    </span>
  )
}

/** Up to four people as overlapping initials, then how many more. */
export function Avatars({ initials, people }: { initials: readonly string[]; people: number }) {
  if (people === 0) {
    return null
  }
  const more = people - initials.length
  return (
    <span role="img" aria-label={`${String(people)} people`} className="flex min-w-0 items-center -space-x-0.5">
      {initials.map((one, index) => (
        <span
          key={index}
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-meta font-medium text-muted-foreground ring-2 ring-card"
        >
          {one}
        </span>
      ))}
      {more > 0 && <span className="pl-2 text-meta text-muted-foreground">+{more}</span>}
    </span>
  )
}

/**
 * A link to an event's call, opened in a new tab, only for https on an allowed video service;
 * any other link shows nothing.
 */
export function CallLink({
  kit,
  href,
  label,
  className,
}: {
  kit: ModKit
  href: string | null
  label: string
  className?: string | undefined
}) {
  const link = joinLink(href)
  if (link === null) {
    return null
  }
  return (
    <kit.Button asChild variant="outline" size="xs" className={kit.cn('relative z-10 rounded-md', className)}>
      <a href={link} target="_blank" rel="noopener noreferrer">
        {label === 'Join' ? <Video /> : <ExternalLink />}
        {label}
      </a>
    </kit.Button>
  )
}
