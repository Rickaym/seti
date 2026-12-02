import { withoutRule, type PermissionBehavior, type RuleEffect, type RuleOutcome } from '@seti/shared'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { RuleDraft } from './rule-draft'

const TITLE: Record<PermissionBehavior, string> = { allow: 'Allow', ask: 'Ask', deny: 'Deny', review: 'Review' }

const EFFECT_TIP: Record<RuleEffect, string> = {
  sends: 'Seti knows this tool sends messages for you',
  deletes: 'Its server marks this tool as deleting or overwriting',
}

const NOTE_TONE: Record<RuleOutcome['kind'], string> = {
  invalid: 'text-destructive',
  moves: 'text-warning',
  there: 'text-muted-foreground',
  new: 'text-muted-foreground',
}

function outcomeText(outcome: RuleOutcome, behavior: PermissionBehavior): string | null {
  switch (outcome.kind) {
    case 'invalid':
      return outcome.reason
    case 'there':
      return 'already there'
    case 'moves':
      return `changes from ${TITLE[outcome.from]} to ${TITLE[behavior]}`
    case 'new':
      return null
  }
}

/** The rules a pasted list holds, each removable and marked with what adding it would do. */
export function RulePreview({
  draft,
  text,
  behavior,
  effects,
  onText,
}: {
  draft: RuleDraft
  text: string
  behavior: PermissionBehavior
  /** What Seti knows the rules being allowed do, such as sends. */
  effects: ReadonlyMap<string, RuleEffect>
  onText: (text: string) => void
}) {
  const count = draft.items.length
  return (
    <div className="px-3 pb-2.5">
      {draft.error !== null && (
        <p role="alert" className="pb-1.5 text-2xs text-destructive">
          {draft.error}
        </p>
      )}
      {count > 0 && (
        <>
          <p className="pb-1 text-2xs text-muted-foreground">{count === 1 ? '1 rule' : `${String(count)} rules`}</p>
          <ul aria-label="Rules to add" className="flex flex-wrap gap-1.5">
            {draft.items.map(({ listed, outcome }) => {
              const note = outcomeText(outcome, behavior)
              const invalid = outcome.kind === 'invalid'
              const effect = outcome.kind === 'there' ? undefined : effects.get(listed.rule)
              return (
                <li
                  key={listed.rule}
                  data-invalid={invalid || undefined}
                  className={cn(
                    'flex max-w-full min-w-0 items-center gap-1.5 border border-border bg-muted/40 pl-2',
                    invalid && 'border-destructive/60',
                    outcome.kind === 'there' && 'opacity-60',
                  )}
                >
                  <code className="min-w-0 truncate font-mono text-2xs" title={listed.rule}>
                    {listed.rule}
                  </code>
                  {effect !== undefined && (
                    <span title={EFFECT_TIP[effect]} className="shrink-0 text-2xs text-muted-foreground">
                      {effect}
                    </span>
                  )}
                  {note !== null && (
                    <span title={note} className={cn('max-w-48 shrink-0 truncate text-2xs', NOTE_TONE[outcome.kind])}>
                      {note}
                    </span>
                  )}
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="pointer-coarse:size-11"
                    aria-label={`Drop ${listed.rule}`}
                    title="Drop"
                    onClick={() => {
                      onText(withoutRule(text, listed))
                    }}
                  >
                    <X />
                  </Button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}
