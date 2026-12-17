/** The reading column: centred at 720px, its rows settling at the bottom like a chat. */
export const CALM_COLUMN = 'mx-auto flex min-h-full max-w-180 flex-col justify-end'

/** A quiet tool line in the column: full width past the column's padding, rounded on hover. */
export const CALM_ROW =
  '-mx-2.5 min-h-7 pointer-coarse:min-h-11 w-[calc(100%+1.25rem)] gap-2.5 rounded-lg px-2.5 hover:bg-muted/50'

/** The detail after a tool line's sentence: paths, commands and counts in quiet mono. */
export const CALM_DETAIL = 'font-mono text-meta text-muted-foreground/80'

/** What needs the user: the one raised, rounded card in the reading column. */
export const CALM_CARD =
  'rounded-[16px] border-transparent bg-surface-raised px-4.5 pt-4 pb-3.5 text-ui shadow-raised dense:rounded-xl dense:px-3.5 dense:pt-3 dense:pb-3 dense:shadow-lift'

/** A button on that card: rounded and roomy. */
export const CALM_BUTTON = 'h-8 rounded-[10px] px-3.5 text-ui dense:px-3'

/** The card's answer, the one place besides the mark that takes the attention colour. */
export const CALM_ANSWER = 'bg-attention text-attention-foreground hover:bg-attention/90 disabled:bg-attention/50'

/** A quiet answer such as Deny: no frame of its own on the card. */
export const CALM_QUIET =
  'border-transparent bg-transparent text-muted-foreground dark:border-transparent dark:bg-transparent'

/** A command or rule on the card, in its own rounded box. */
export const CALM_CODE = 'rounded-[10px] bg-code px-3 py-2.5 text-ui inset-shadow-sunken'

/** The user's own message as a bubble at the right of the column, on the agent's faint wash. */
export const CALM_BUBBLE =
  'ml-auto w-fit max-w-[78%] rounded-[18px_18px_6px_18px] border-0 bg-(--agent-faint) px-4 py-2.5 text-prose leading-relaxed dense:text-ui dense:max-w-[85%] dense:px-3.5 dense:py-2'
