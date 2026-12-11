import type { ModDetail } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { ModSettingControl } from '@/panels/settings/mods/ModSettingsPage'
import { useModSettingsSave } from '@/panels/settings/mods/use-mod-settings-save'
import type { SkyEntry } from './sky-entries'

/** The settings a sky mod offers in Today, such as Weather and units, saved as its page does. */
export function SkySettings({ entry }: { entry: SkyEntry }) {
  const [detail, setDetail] = useState<ModDetail | null>(null)
  const shown = entry.sky.settings ?? []
  const wanted = shown.length > 0
  useEffect(() => {
    if (!wanted) {
      return undefined
    }
    let live = true
    apiGet<ModDetail>(`/mods/${entry.mod}`).then(
      (next) => {
        if (live) {
          setDetail(next)
        }
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [entry.mod, wanted])
  const save = useModSettingsSave(entry.mod, setDetail)
  const rows = detail?.settings.filter((setting) => shown.includes(setting.key)) ?? []
  if (rows.length === 0) {
    return null
  }
  return (
    <div className="grid gap-2 border-t border-border pt-3">
      {rows.map(({ key, field, value }) => (
        <div key={key} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm">{field.title}</div>
            {field.description !== undefined && <div className="text-muted-foreground">{field.description}</div>}
          </div>
          <ModSettingControl name={key} field={field} value={value} save={save} />
        </div>
      ))}
    </div>
  )
}
