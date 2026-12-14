import { memoryRoomText, memoryShort, memoryWaitersText } from '@seti/shared'
import { MemoryStick } from 'lucide-react'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { useSystem } from '@/hooks/useSystem'
import { navigate } from '@/lib/route'

const UNDER_TITLE = 'New turns wait for memory'
const QUEUED_TITLE = 'Turns start as memory allows'

/**
 * Shows only while available memory is under Seti's floor or turns still wait for it: how far
 * memory is from what a turn needs and how many agents wait; opens Resources.
 */
export function MemoryItem() {
  const memory = useSystem().data?.memory
  if (memory === undefined || !memoryShort(memory)) {
    return null
  }
  const title = memory.under ? UNDER_TITLE : QUEUED_TITLE
  const waiters = memoryWaitersText(memory.waiting.length)
  return (
    <StatusBarItem
      label={title}
      name="Memory"
      tone="warning"
      tooltip={
        <ItemHint title={title}>
          <span>
            Memory: {memoryRoomText(memory)}.{waiters === null ? '' : ` ${waiters}.`}
          </span>
          <span>Running turns go on. Click for resources.</span>
        </ItemHint>
      }
      onClick={() => {
        navigate('settings', 'resources')
      }}
    >
      <MemoryStick className="size-3.5" />
      <span className="tabular-nums">{memory.waiting.length}</span>
    </StatusBarItem>
  )
}
