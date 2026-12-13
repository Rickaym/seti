import { cn } from '@/lib/utils'

/** Raw text inside a fold, such as a tool's full input or an error as it came. */
export const FOLD_TEXT = cn(
  'mt-1 max-h-60 overflow-auto font-mono break-all whitespace-pre-wrap text-muted-foreground',
  // ps and pe, not px: a settings card's frame widens descendants that carry px-3.
  'rounded-[10px] bg-code ps-3 pe-3 py-2.5 text-meta',
)
