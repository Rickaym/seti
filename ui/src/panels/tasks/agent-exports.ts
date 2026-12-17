import { useSyncExternalStore } from 'react'
import { errorText } from '@/api'
import { toast } from '@/lib/toast'
import { downloadAgentFile } from '@/panels/tasks/agent-file'

/** Agents whose export this page is waiting for; a long one scans for a while. */
const exporting = new Set<string>()
const listeners = new Set<() => void>()
let version = 0

function changed(): void {
  version += 1
  for (const listener of listeners) {
    listener()
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Re-renders the caller when an export starts or ends, so its Export row stays honest. */
export const useExports = (): number => useSyncExternalStore(subscribe, () => version)

export const isExporting = (taskId: string): boolean => exporting.has(taskId)

/** Exports the agent once at a time, saying so while the file is prepared. */
export async function exportAgentFile(taskId: string, title: string): Promise<void> {
  if (exporting.has(taskId)) {
    return
  }
  const id = `agent-export-${taskId}`
  exporting.add(taskId)
  changed()
  toast.info('Preparing the file...', { id, source: title, duration: Infinity })
  try {
    await downloadAgentFile(taskId)
    toast.success('Exported to a file', { id, source: title })
  } catch (e) {
    toast.error(errorText(e), { id, source: title })
  } finally {
    exporting.delete(taskId)
    changed()
  }
}
