import type { ModIcon, ModKit } from '@seti/mod-api'
import type { CallService } from './join.js'

const LETTERS = new Map<string, ModIcon>()

/** A plain first letter for a service with no mark in Seti's set, never its logo; one per letter. */
function letterMark(name: string): ModIcon {
  const letter = name.replace(/^Microsoft /, '').slice(0, 1)
  const known = LETTERS.get(letter)
  if (known !== undefined) {
    return known
  }
  const mark: ModIcon = ({ className }) => (
    <span
      aria-hidden
      className={`flex items-center justify-center text-ui leading-none font-semibold ${className ?? ''}`}
    >
      {letter}
    </span>
  )
  LETTERS.set(letter, mark)
  return mark
}

/** The mark of the service a meeting's link opens, named for screen readers. */
export function CallMark({ kit, service, className }: { kit: ModKit; service: CallService; className: string }) {
  return (
    <span role="img" aria-label={service.name} data-call-service={service.icon ?? 'letter'} className="flex">
      <kit.ServiceIcon icon={service.icon} fallback={letterMark(service.name)} className={className} />
    </span>
  )
}
