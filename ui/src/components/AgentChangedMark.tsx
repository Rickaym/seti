import { Bot } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Badge } from '@/components/ui/badge'

export function AgentChangedMark() {
  return (
    <Hint text="An agent changed this since you last looked. Open it to see the history.">
      <Badge className="bg-actor-agent/20 text-foreground">
        <Bot aria-hidden />
        changed by agent
      </Badge>
    </Hint>
  )
}
