import type { ReactNode } from 'react'

/** A muted line in a card or list that says it is empty, still loading or unavailable. */
export function CardNote({ children }: { children: ReactNode }) {
  return <p className="px-3 py-3 text-xs text-muted-foreground">{children}</p>
}
