import { cn } from '@/lib/utils'

/** A field that sits on the surface it is drawn on, as quiet as the message box. */
export const FIELD = 'rounded-[12px] bg-transparent shadow-none dark:bg-transparent'

/** A chip that presses on and off, its colours easing between the two. */
export const chipClass = (on: boolean) =>
  cn(
    'h-8 shrink-0 rounded-full bg-transparent px-3 duration-200 ease-out pointer-coarse:min-h-11 dark:bg-transparent motion-reduce:transition-none',
    on &&
      'border-(--agent-hairline) bg-(--agent-faint) text-foreground hover:bg-(--agent-faint) dark:border-(--agent-hairline) dark:bg-(--agent-faint) dark:hover:bg-(--agent-faint)',
  )
