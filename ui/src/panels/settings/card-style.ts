import { cn } from '@/lib/utils'

/** The rounded card, whose rows and notes keep the header's inset. */
export const CALM_FRAME =
  'overflow-clip rounded-[1rem] bg-popover text-ui [&_.p-3]:px-4.5 [&_.px-3:not([class*=pl-])]:px-4.5'

/** A card's frame and its header strip: the card is rounded, with no rule under the title. */
export const CARD_FRAME = cn('scroll-mt-4 border border-border', CALM_FRAME)
export const CARD_HEAD = cn(
  'flex items-center justify-between gap-3 max-[48rem]:flex-wrap max-[48rem]:gap-y-1',
  'min-h-0 px-4.5 pt-3.5 pb-1',
)
export const CARD_TITLE = 'min-w-0 font-semibold wrap-anywhere text-ui'
