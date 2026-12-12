import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { useCommandScope } from '@/components/palette/command-scope'
import { AgentFrame } from '@/panels/tasks/AgentFrame'
import { useAgentFrame, type AgentFrame as Frame } from '@/panels/tasks/agent-frame'

const frame = (over: Partial<Frame> = {}): Frame => ({ id: 'p1', focused: true, draggable: true, menu: [], ...over })

function Probe() {
  const shown = useAgentFrame()
  return <p>{`${shown?.id ?? 'alone'} ${String(useCommandScope())}`}</p>
}

describe('the agent frame', () => {
  it('hands the agent view its frame, and keys only while the frame is focused', () => {
    expect(renderToStaticMarkup(<Probe />)).toContain('alone true')
    const focused = renderToStaticMarkup(
      <AgentFrame frame={frame()}>
        <Probe />
      </AgentFrame>,
    )
    expect(focused).toBe('<div data-agent-frame="" data-density="compact" class="contents"><p>p1 true</p></div>')
    const behind = renderToStaticMarkup(
      <AgentFrame frame={frame({ focused: false })}>
        <Probe />
      </AgentFrame>,
    )
    expect(behind).toContain('p1 false')
  })
})
