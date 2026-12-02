import type { McpDefaultInput, McpHostInput, McpSelectionEntry } from '@seti/shared'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { toast } from '@/lib/toast'

/** Every MCP server Seti knows and whether new agents get it; null while loading. */
export function useMcpSelection() {
  const [entries, setEntries] = useState<McpSelectionEntry[] | null>(null)
  const load = useCallback(() => {
    apiGet<McpSelectionEntry[]>('/mcp/selection')
      .then(setEntries)
      .catch((e: unknown) => {
        setEntries([])
        toast.error(errorText(e))
      })
  }, [])
  useEffect(load, [load])

  const saveDefault = async (name: string, enabled: boolean) => {
    try {
      const body: McpDefaultInput = { enabled }
      setEntries(await apiPut<McpSelectionEntry[]>(`/mcp/defaults/${encodeURIComponent(name)}`, body))
      toast.success(`${name} is ${enabled ? 'on' : 'off'} by default`, { phoneQuiet: true })
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  const saveHost = async (name: string, on: boolean) => {
    try {
      const body: McpHostInput = { on }
      setEntries(await apiPut<McpSelectionEntry[]>(`/mcp/host/${encodeURIComponent(name)}`, body))
      toast.success(
        on ? `${name} runs on the host from each agent's next session` : `${name} runs in each sandbox again`,
      )
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  return { entries, saveDefault, saveHost }
}
