import type { Heard } from './useListening.js'

/** A span of play as m:ss, such as 3:07. */
export function playTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`
}

/** What plays in one line, as the rail's tooltip and the card's label say it. */
export function listeningLine({ listening }: Pick<Heard, 'listening'>): string {
  const joiner = listening.kind === 'episode' ? 'from' : 'by'
  const by = listening.by === '' ? '' : ` ${joiner} ${listening.by}`
  return `${listening.playing ? 'Listening' : 'Paused'}: ${listening.title}${by}`
}
