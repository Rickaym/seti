/** A row of the Calm list: rounded, no rule under it, with hover, focus, selected and pressed. */
export const CALM_ROW =
  'focus-ring-inset relative flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-accent active:bg-accent/70 pointer-coarse:min-h-11'

/** The open agent's row: the faint wash of its colour, or the accent for one without a colour. */
export const CALM_SELECTED = 'bg-(--agent-faint) hover:bg-(--agent-faint)'
