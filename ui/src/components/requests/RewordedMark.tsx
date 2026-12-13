import { RefreshCw } from 'lucide-react'

/** A polite live region that says Updated while a shown request's words have just changed. */
export function RewordedMark({ updated }: { updated: boolean }) {
  return (
    <span
      role="status"
      aria-live="polite"
      data-testid="request-updated"
      className="flex items-center gap-1 text-2xs text-muted-foreground"
    >
      {updated && (
        <>
          <RefreshCw className="size-3" aria-hidden />
          Updated
        </>
      )}
    </span>
  )
}
