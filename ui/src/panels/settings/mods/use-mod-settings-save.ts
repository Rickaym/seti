import type { ModDetail } from '@seti/shared'
import { useCallback } from 'react'
import { apiPatch, errorText } from '@/api'
import { toast } from '@/lib/toast'
import { refreshModSettings } from '@/mods/mod-settings'

export type Save = (
  change: { settings?: Record<string, unknown>; notifications?: Record<string, boolean> },
  settled?: (saved: boolean) => void,
) => void

/** Saves a mod's settings and notification kinds, then hands back the mod as Seti now has it. */
export function useModSettingsSave(id: string, onSaved: (detail: ModDetail) => void): Save {
  return useCallback(
    (change, settled) => {
      apiPatch<ModDetail>(`/mods/${id}`, change).then(
        (next) => {
          onSaved(next)
          refreshModSettings(id)
          settled?.(true)
        },
        (e: unknown) => {
          settled?.(false)
          toast.error('Seti did not save the setting', { description: errorText(e) })
        },
      )
    },
    [id, onSaved],
  )
}
