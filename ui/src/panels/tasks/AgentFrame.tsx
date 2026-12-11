import type { ReactNode } from 'react'
import { CommandScope } from '@/components/palette/command-scope'
import { AgentFrameContext, type AgentFrame as Frame } from '@/panels/tasks/agent-frame'

/**
 * Frames the agent view inside it; its palette commands, find and Esc work only while focused.
 * Calm parts inside take their compact density through the `dense` variant.
 */
export function AgentFrame({ frame, children }: { frame: Frame; children: ReactNode }) {
  return (
    <CommandScope value={frame.focused}>
      <AgentFrameContext value={frame}>
        <div data-agent-frame="" data-density="compact" className="contents">
          {children}
        </div>
      </AgentFrameContext>
    </CommandScope>
  )
}
