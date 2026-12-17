import type { Task } from '@seti/shared'
import { FileUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { toast } from '@/lib/toast'
import { loadAgentFile } from '@/panels/tasks/agent-file'

/** Picks an agent file exported from another Seti and loads it as a new agent. */
export function FromFile({ onDone }: { onDone: (task: Task) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const flight = useRef<AbortController | null>(null)
  const { currentId } = useCurrentWorkspace()
  const [loading, setLoading] = useState(false)
  useEffect(
    () => () => {
      flight.current?.abort()
    },
    [],
  )

  const load = async (file: File) => {
    flight.current = new AbortController()
    setLoading(true)
    try {
      const task = await loadAgentFile(file, currentId, flight.current.signal)
      toast.success(`Loaded "${task.title}"`)
      onDone(task)
    } catch (e) {
      if (!flight.current.signal.aborted) {
        toast.error(errorText(e), { source: file.name })
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".gz,application/gzip"
        aria-label="Agent file"
        onChange={(e) => {
          const field = e.currentTarget
          const [file] = field.files ?? []
          field.value = ''
          if (file !== undefined) {
            void load(file)
          }
        }}
      />
      <Hint text="Load an agent exported from another Seti, with its conversation" side="top">
        <Button
          variant="outline"
          aria-label={loading ? undefined : 'Load an agent file'}
          disabled={loading}
          onClick={() => input.current?.click()}
        >
          <FileUp />
          {loading ? 'Loading...' : 'From file'}
        </Button>
      </Hint>
    </>
  )
}
