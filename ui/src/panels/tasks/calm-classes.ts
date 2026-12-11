/** The Calm reading column: centred at 720px, its rows settling at the bottom like a chat. */
export const CALM_COLUMN = 'calm:mx-auto calm:flex calm:min-h-full calm:max-w-180 calm:flex-col calm:justify-end'

/** A quiet tool line in the Calm column: full width past the column's padding, rounded on hover. */
export const CALM_ROW =
  'calm:-mx-2.5 calm:min-h-7 calm:pointer-coarse:min-h-11 calm:w-[calc(100%+1.25rem)] calm:gap-2.5 calm:rounded-lg calm:px-2.5 calm:hover:bg-muted/50'

/** The detail after a tool line's sentence: paths, commands and counts in quiet mono. */
export const CALM_DETAIL = 'calm:font-mono calm:text-xs calm:text-muted-foreground/80'

/** What needs the user: the one raised, rounded card in the Calm column. */
export const CALM_CARD =
  'calm:rounded-[16px] calm:border-input calm:bg-card calm:px-4.5 calm:pt-4 calm:pb-3.5 calm:text-[13px] calm:shadow-md dense:rounded-xl dense:px-3.5 dense:pt-3 dense:pb-3 dense:shadow-none'

/** A button on that card: rounded and roomy, the classic size kept elsewhere. */
export const CALM_BUTTON = 'calm:h-9 calm:rounded-[10px] calm:px-3.5 calm:text-sm dense:h-8 dense:px-3'

/** The card's answer, the one place besides the mark that takes the attention colour. */
export const CALM_ANSWER =
  'calm:bg-attention calm:text-attention-foreground calm:hover:bg-attention/90 calm:disabled:bg-attention/50'

/** A quiet answer such as Deny: no frame of its own on the card. */
export const CALM_QUIET = 'calm:border-transparent calm:bg-transparent calm:text-muted-foreground'

/** A command or rule on the card, in its own rounded box. */
export const CALM_CODE =
  'calm:rounded-[10px] calm:border calm:border-border calm:bg-code calm:px-3 calm:py-2.5 calm:text-[13px]'

/** The user's own message as a bubble at the right of the Calm column, on the agent's faint wash. */
export const CALM_BUBBLE =
  'calm:ml-auto calm:w-fit calm:max-w-[78%] calm:rounded-[18px_18px_6px_18px] calm:border-0 calm:bg-(--agent-faint) calm:px-4 calm:py-2.5 calm:text-[14.5px] calm:leading-normal dense:max-w-[85%] dense:px-3.5 dense:py-2 dense:text-sm'
