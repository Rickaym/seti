/** A row of the agent list: flat on the sidebar, lifting a little on hover, pressed back down. */
export const CALM_ROW =
  'focus-ring-inset relative flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-[color,background-color,box-shadow] max-md:py-2 hover:bg-surface-raised/70 hover:shadow-lift active:bg-accent/70 active:shadow-none pointer-coarse:min-h-11'

/** The open agent's row: raised toward the content it opens, on a trace of the agent's colour. */
export const CALM_SELECTED = 'bg-(--agent-raised) shadow-raised hover:bg-(--agent-raised) hover:shadow-raised'
