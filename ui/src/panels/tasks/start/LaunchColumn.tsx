import type { Ref } from 'react'
import { cn } from '@/lib/utils'
import { CALM_BUBBLE, CALM_COLUMN } from '@/panels/tasks/calm-classes'
import { StartingLine } from './StartingLine'

const BUBBLE = cn('border-primary/30 whitespace-pre-wrap', CALM_BUBBLE)

interface LaunchColumnProps {
  /** The first message, then any sent while the agent is set up. */
  messages: readonly string[]
  /** What Seti is doing to set the agent up, as its quiet line says. */
  status: string
  bubble: Ref<HTMLDivElement>
  line: Ref<HTMLDivElement>
}

/**
 * The new agent's conversation while Seti sets it up, laid out as its transcript lays out the
 * same messages, so the agent's own view takes over without a shift.
 */
export function LaunchColumn({ messages, status, bubble, line }: LaunchColumnProps) {
  const [first, ...later] = messages
  return (
    <div className="relative min-h-0 flex-1">
      <div className="h-full overflow-y-auto bg-background px-5 py-4 [overflow-anchor:none] max-md:px-3 max-md:py-3 max-md:pb-[calc(0.75rem+var(--notice-bar-room,0px))]">
        <div className={CALM_COLUMN}>
          <div className="calm-turns space-y-0">
            <div data-testid="first-message" className="space-y-1">
              <div ref={bubble} data-own-bubble="" className={BUBBLE}>
                {first}
              </div>
            </div>
          </div>
          {later.map((text, index) => (
            <div key={`${String(index)}-${text}`} className="mt-4 space-y-1">
              <div data-own-bubble="" className={BUBBLE}>
                {text}
              </div>
            </div>
          ))}
          <div ref={line}>
            <StartingLine text={status} />
          </div>
        </div>
      </div>
    </div>
  )
}
