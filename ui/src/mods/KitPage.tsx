import type { ModKit } from '@seti/mod-api'
import type { ComponentProps } from 'react'
import { CalmSettingsBody, CalmSettingsHeader } from '@/panels/settings/calm-page'

/** A mod's section page in the settings page scaffold; its header names it without the icon. */
export function KitPage({ title, description, actions, children }: ComponentProps<ModKit['Page']>) {
  return (
    <CalmSettingsBody
      narrow={false}
      header={<CalmSettingsHeader title={title} description={description} actions={actions} root={null} back={null} />}
    >
      <div className="flex flex-col gap-4 text-sm">{children}</div>
    </CalmSettingsBody>
  )
}
