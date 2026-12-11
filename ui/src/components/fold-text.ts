import { cn } from '@/lib/utils'

/** Raw text inside a fold, such as a tool's full input or an error as it came. */
export const FOLD_TEXT = cn(
  'mt-1 max-h-60 overflow-auto bg-muted p-2 font-mono text-2xs break-all whitespace-pre-wrap text-muted-foreground',
  'calm:rounded-[10px] calm:bg-code calm:px-3 calm:py-2.5 calm:text-meta',
)
