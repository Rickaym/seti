import type { McpHostInput, McpSlackClient } from '@seti/shared'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { toast } from '@/lib/toast'

/** The servers that offer Slack's tools and whether the user marked each as their Slack. */
export function useSlackClients() {
  const [clients, setClients] = useState<McpSlackClient[]>([])
  const load = useCallback(() => {
    apiGet<McpSlackClient[]>('/mcp/slack-clients')
      .then(setClients)
      .catch((e: unknown) => {
        toast.error(errorText(e))
      })
  }, [])
  useEffect(load, [load])

  const save = async (name: string, on: boolean) => {
    try {
      const body: McpHostInput = { on }
      setClients(await apiPut<McpSlackClient[]>(`/mcp/slack-clients/${encodeURIComponent(name)}`, body))
      toast.success(on ? `${name} is your Slack` : `${name} is no longer marked as your Slack`)
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  return { clients: new Map(clients.map((client) => [client.name, client.state])), save }
}
