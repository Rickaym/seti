import { Brain } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import type { LiveExchange } from './rows'

/** What a running think is doing, shown under the transcript while the typed reply waits on it. */
export function ThinkingLine({ live }: { live: LiveExchange | null }) {
  const text = live?.thinking
  if (text === undefined || text === null) {
    return null
  }
  return (
    <div className="shrink-0 pt-2 px-8 max-md:px-2.5">
      <Hint slow text={plainLine(text)}>
        <p
          role="status"
          aria-label="Thinking"
          className="mx-auto flex w-full items-center gap-2 text-xs text-muted-foreground max-w-reading"
        >
          <Brain className="size-3.5 shrink-0 animate-pulse text-running" aria-hidden="true" />
          <span className="shrink-0 font-semibold text-foreground">Thinking</span>
          <MarkdownLine text={text} className="min-w-0 flex-1 truncate" />
        </p>
      </Hint>
    </div>
  )
}
