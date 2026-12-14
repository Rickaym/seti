import {
  describeHostPattern,
  entryHost,
  hostPatternCaution,
  isHostPattern,
  isSubdomainWildcard,
  patternSuggestions,
  type PatternSuggestion,
} from '@seti/shared'
import { Combine, TriangleAlert } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'

/** One row offering to replace listed hosts with the one pattern that covers them. */
function SuggestionRow({
  suggestion,
  disabled,
  onApply,
}: {
  suggestion: PatternSuggestion
  disabled: boolean
  onApply: (suggestion: PatternSuggestion) => void
}) {
  const count = suggestion.replaces.length
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-2 py-1.5">
      <span className="min-w-0 flex-1 break-all">
        {count} {count === 1 ? 'host matches' : 'hosts match'} <code className="font-mono">{suggestion.entry}</code>:
        replace with one pattern
      </span>
      <Hint text={`Remove ${suggestion.replaces.join(', ')} and keep ${suggestion.entry}`}>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            onApply(suggestion)
          }}
        >
          <Combine />
          Replace
        </Button>
      </Hint>
    </li>
  )
}

/** A listed pattern with what it covers and, under a shared suffix, its caution. */
function PatternRow({ entry }: { entry: string }) {
  const host = entryHost(entry)
  const caution = hostPatternCaution(host)
  return (
    <li className="flex flex-col gap-0.5">
      <code className="font-mono break-all">{entry}</code>
      <span className="text-muted-foreground">{describeHostPattern(host)}</span>
      {caution !== null && (
        <span className="flex items-start gap-1 text-warning-text">
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          {caution}
        </span>
      )}
    </li>
  )
}

/** The allowlist's patterns, what each covers, and hosts one pattern could stand for. */
export function HostPatterns({
  entries,
  disabled,
  onApply,
}: {
  entries: readonly string[]
  disabled: boolean
  onApply: (suggestion: PatternSuggestion) => void
}) {
  const suggestions = patternSuggestions(entries)
  const patterns = entries.filter((entry) => isHostPattern(entry) && !isSubdomainWildcard(entryHost(entry)))
  if (suggestions.length === 0 && patterns.length === 0) {
    return null
  }
  return (
    <div className="space-y-2 text-meta">
      {suggestions.length > 0 && (
        <ul aria-label="Pattern suggestions" className="space-y-1">
          {suggestions.map((suggestion) => (
            <SuggestionRow key={suggestion.entry} suggestion={suggestion} disabled={disabled} onApply={onApply} />
          ))}
        </ul>
      )}
      {patterns.length > 0 && (
        <ul aria-label="Host patterns" className="space-y-1.5">
          {patterns.map((entry) => (
            <PatternRow key={entry} entry={entry} />
          ))}
        </ul>
      )}
    </div>
  )
}
