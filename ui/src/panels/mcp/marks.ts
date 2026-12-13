import type { MarkChoice, McpMark, McpMarkInput } from '@seti/shared'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPut, apiRequest, errorText } from '@/api'
import { toast } from '@/lib/toast'

const CHOICE_WORDS: Record<MarkChoice, string> = {
  'slack-client': 'your Slack',
  slack: 'Slack',
  mail: 'mail',
  whatsapp: 'WhatsApp',
}

/** The servers of the user's own config the user may treat as a messaging service, and how. */
export function useMarks() {
  const [marks, setMarks] = useState<McpMark[]>([])
  const load = useCallback(() => {
    apiGet<McpMark[]>('/mcp/marks')
      .then(setMarks)
      .catch((e: unknown) => {
        toast.error(errorText(e))
      })
  }, [])
  useEffect(load, [load])

  /** Saves the choice, or clears the mark for none; true once it is saved. */
  const save = async (name: string, input: McpMarkInput | null): Promise<boolean> => {
    const path = `/mcp/marks/${encodeURIComponent(name)}`
    try {
      setMarks(input === null ? await apiRequest<McpMark[]>('DELETE', path) : await apiPut<McpMark[]>(path, input))
      toast.success(
        input === null ? `${name} reads as any other server` : `${name} is treated as ${CHOICE_WORDS[input.service]}`,
      )
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    }
  }

  return { marks: new Map(marks.map((mark) => [mark.name, mark])), save }
}
