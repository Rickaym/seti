/** A row of the agent list: rounded, no rule under it, with hover, focus, selected and pressed. */
export const CALM_ROW =
  'focus-ring-inset relative flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors max-md:py-2 hover:bg-accent active:bg-accent/70 pointer-coarse:min-h-11'

/** The open agent's row: a wash of its colour with a hairline of it, or the accent without one. */
export const CALM_SELECTED = 'bg-(--agent-faint) inset-ring inset-ring-(--agent-hairline) hover:bg-(--agent-faint)'
