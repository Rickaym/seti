import { cn } from '@/lib/utils'

/** Direction A's radii for the controls inside an overlay, which are square in the classic frame. */
export const CALM_CONTROLS = cn(
  'calm:[&_[data-slot=button]]:rounded-lg calm:[&_[data-slot=input]]:rounded-lg calm:[&_[data-slot=textarea]]:rounded-lg',
  'calm:[&_[data-slot$=-trigger]]:rounded-lg calm:[&_[data-slot=badge]]:rounded-md',
)

/** A Calm overlay's frame: rounded, a hairline in the input colour and a soft, deep shadow. */
export const CALM_SURFACE = 'calm:rounded-2xl calm:border calm:border-input calm:shadow-2xl calm:ring-0'

/** A key as Calm draws it: a small outlined cap in the interface font. */
export const CALM_KBD =
  'calm:rounded-[5px] calm:border calm:border-border calm:bg-background calm:px-1.5 calm:py-0.5 calm:font-sans calm:text-[11px] calm:leading-none calm:font-medium calm:tracking-normal'

/** A small rounded tile that holds an overlay's icon, as a dialog title or a notice shows it. */
export const CALM_ICON_TILE =
  'calm:grid calm:size-7 calm:shrink-0 calm:place-items-center calm:rounded-[9px] calm:bg-accent calm:text-muted-foreground'
