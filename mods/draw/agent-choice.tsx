import type { UiModApi } from '@seti/mod-api'
import { useState } from 'react'
import { AgentPicker } from './AgentPicker.js'

/** The agent an action goes to: the one on screen, else the one the user picks right then. */
export interface ChosenAgent {
  id: string
  title: string
}

/** Runs `then` with the agent on screen, or asks for one first; answers the picker to draw. */
export function useAgentChoice(api: UiModApi, prompt: string) {
  const [waiting, setWaiting] = useState<((agent: ChosenAgent) => void) | null>(null)
  const agents = api.agents.useList()
  const choose = (then: (agent: ChosenAgent) => void) => {
    const shown = api.agents.shown()
    const task = agents.find((entry) => entry.id === shown)
    if (task === undefined) {
      setWaiting(() => then)
    } else {
      then({ id: task.id, title: task.title })
    }
  }
  const picker =
    waiting === null ? null : (
      <AgentPicker
        api={api}
        title="Which agent?"
        prompt={prompt}
        onPick={(agent) => {
          setWaiting(null)
          waiting(agent)
        }}
        onClose={() => {
          setWaiting(null)
        }}
      />
    )
  return { choose, picker }
}
