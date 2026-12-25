import type { ModDetail } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { SlackSettings } from './mods/SlackSettings'
import { useModSettingsSave } from './mods/use-mod-settings-save'

export function SlackEditor() {
  const [detail, setDetail] = useState<ModDetail | null>(null)
  const [error, setError] = useState('')
  const save = useModSettingsSave('native-slack', setDetail)
  useEffect(() => {
    const controller = new AbortController()
    apiGet<ModDetail>('/mods/native-slack', controller.signal).then(setDetail, (e: unknown) => {
      if (!controller.signal.aborted) {
        setError(errorText(e))
      }
    })
    return () => {
      controller.abort()
    }
  }, [])
  if (error !== '') {
    return <p role="alert">{error}</p>
  }
  return detail ? <SlackSettings detail={detail} save={save} /> : <p role="status">Loading Slack access...</p>
}
