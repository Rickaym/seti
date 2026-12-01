import type { UsageReport } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'

export type UsageRange = '7' | '30' | '90' | 'custom'

export interface UsageFilter {
  range: UsageRange
  from: string
  to: string
  /** A workspace id, or `all`. */
  workspace: string
  agent: { id: string; name: string } | null
}

const REFRESH_MS = 60_000

function queryOf(filter: UsageFilter): string | null {
  const params = new URLSearchParams({ workspace: filter.workspace })
  if (filter.range === 'custom') {
    if (filter.from === '' || filter.to === '' || filter.from > filter.to) {
      return null
    }
    params.set('from', filter.from)
    params.set('to', filter.to)
  } else {
    params.set('days', filter.range)
  }
  if (filter.agent !== null) {
    params.set('agent', filter.agent.id)
  }
  return params.toString()
}

interface UsageState {
  query: string
  report: UsageReport | null
  error: string | null
}

/** The usage roll-up for a filter, read again every minute while the page is open. */
export function useUsage(filter: UsageFilter): { report: UsageReport | null; error: string | null; valid: boolean } {
  const query = queryOf(filter)
  const [state, setState] = useState<UsageState | null>(null)
  useEffect(() => {
    if (query === null) {
      return undefined
    }
    let current = true
    const load = () => {
      apiGet<UsageReport>(`/usage?${query}`)
        .then((report) => {
          if (current) {
            setState({ query, report, error: null })
          }
        })
        .catch((e: unknown) => {
          if (current) {
            setState((prev) => ({ query, report: prev?.query === query ? prev.report : null, error: errorText(e) }))
          }
        })
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [query])
  const fresh = state !== null && state.query === query
  return { report: fresh ? state.report : null, error: fresh ? state.error : null, valid: query !== null }
}
