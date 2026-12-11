import { cn } from '@/lib/utils'

/** Calm's rounded card, whose rows and notes keep the header's inset instead of the classic 12px. */
export const CALM_FRAME =
  'calm:rounded-[1rem] calm:bg-popover calm:text-[0.8125rem] calm:[&_.p-3]:px-4.5 calm:[&_.px-3:not([class*=pl-])]:px-4.5'

/** A card's frame and its header strip; Calm rounds the card and drops the rule under the title. */
export const CARD_FRAME = cn('scroll-mt-4 border border-border bg-card text-xs', CALM_FRAME)
export const CARD_HEAD = cn(
  'flex min-h-9 items-center justify-between gap-3 px-3 py-2 max-[48rem]:flex-wrap max-[48rem]:gap-y-1',
  'calm:min-h-0 calm:px-4.5 calm:pt-3.5 calm:pb-1',
)
export const CARD_TITLE = 'min-w-0 text-sm font-semibold wrap-anywhere calm:text-[0.90625rem]'
