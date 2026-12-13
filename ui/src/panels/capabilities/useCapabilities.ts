import type { CapabilitiesSnapshot } from '@seti/shared'
import { useCallback, useEffect, useState } from 'react'
import { apiGet, apiPost, errorText } from '@/api'

interface Request {
  refresh: boolean
  n: number
}

async function fetchSnapshot({ refresh }: Request): Promise<CapabilitiesSnapshot> {
  return refresh
    ? apiPost<CapabilitiesSnapshot>('/capabilities/refresh', {})
    : apiGet<CapabilitiesSnapshot>('/capabilities')
}

export function useCapabilities() {
  const [request, setRequest] = useState<Request>({ refresh: false, n: 0 })
  const [snapshot, setSnapshot] = useState<CapabilitiesSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let stale = false
    fetchSnapshot(request)
      .then((next) => {
        if (!stale) {
          setSnapshot(next)
          setError('')
        }
      })
      .catch((e: unknown) => {
        if (!stale) {
          setError(errorText(e))
        }
      })
      .finally(() => {
        if (!stale) {
          setLoading(false)
        }
      })
    return () => {
      stale = true
    }
  }, [request])

  const refresh = useCallback(() => {
    setLoading(true)
    setRequest((r) => ({ refresh: true, n: r.n + 1 }))
  }, [])

  const reload = useCallback(() => {
    setLoading(true)
    setRequest((r) => ({ refresh: false, n: r.n + 1 }))
  }, [])

  return { snapshot, loading, error, refresh, reload }
}
