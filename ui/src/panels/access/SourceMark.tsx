import { Hint } from '@/components/Hint'
import { Badge } from '@/components/ui/badge'

/** Whether a setting is this agent's own choice or comes from elsewhere, named by `label`. */
export function SourceMark({ custom, hint, label }: { custom: boolean; hint: string; label?: string }) {
  return (
    <Hint text={hint}>
      {custom ? (
        <Badge variant="primary">{label ?? 'Custom'}</Badge>
      ) : (
        <span className="shrink-0 text-meta text-muted-foreground">{label ?? 'Inherited'}</span>
      )}
    </Hint>
  )
}
