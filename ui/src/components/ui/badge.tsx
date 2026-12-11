import { cva, type VariantProps } from 'class-variance-authority'
import type * as React from 'react'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 border border-transparent px-1.5 py-px text-2xs font-semibold whitespace-nowrap uppercase [&>svg]:pointer-events-none [&>svg]:size-3 calm:rounded-md calm:font-medium calm:normal-case',
  {
    variants: {
      variant: {
        muted: 'bg-muted text-muted-foreground',
        outline: 'border-border text-muted-foreground',
        primary: 'bg-primary/15 text-primary',
        running: 'bg-primary/15 text-primary calm:bg-running/15 calm:text-running',
        success: 'bg-success/20 text-foreground',
        warning: 'bg-warning/20 text-foreground',
        destructive: 'bg-destructive/20 text-destructive',
      },
      strong: { true: '', false: '' },
    },
    compoundVariants: [
      { variant: 'primary', strong: true, className: 'bg-primary text-primary-foreground' },
      {
        variant: 'running',
        strong: true,
        className: 'bg-primary text-primary-foreground calm:bg-running calm:text-primary-foreground',
      },
      { variant: 'success', strong: true, className: 'bg-success text-success-foreground' },
      { variant: 'warning', strong: true, className: 'bg-warning/40' },
    ],
    defaultVariants: { variant: 'muted', strong: false },
  },
)

type BadgeProps = React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>

/** A short label on a row, such as a state or a kind; `strong` fills it for a state that matters. */
function Badge({ className, variant, strong, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      data-variant={variant ?? 'muted'}
      className={cn(badgeVariants({ variant, strong }), className)}
      {...props}
    />
  )
}

export { Badge }
export type BadgeVariant = NonNullable<BadgeProps['variant']>
