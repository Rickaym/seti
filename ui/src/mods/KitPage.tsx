import type { ModKit } from '@seti/mod-api'
import type { ComponentProps } from 'react'
import { useCalmLayout } from '@/components/theme/layout'
import { CalmSettingsBody, CalmSettingsHeader } from '@/panels/settings/calm-page'

/** A mod's section page: the Calm page scaffold, or a centred column under a header in classic. */
export function KitPage({ title, icon: Icon, description, actions, children }: ComponentProps<ModKit['Page']>) {
  const [calm] = useCalmLayout()
  if (calm) {
    return (
      <CalmSettingsBody
        narrow={false}
        header={
          <CalmSettingsHeader title={title} description={description} actions={actions} root={null} back={null} />
        }
      >
        <div className="flex flex-col gap-4 text-sm">{children}</div>
      </CalmSettingsBody>
    )
  }
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 text-sm">
      <header className="flex items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Icon className="size-4" />
          {title}
        </h1>
        {actions}
      </header>
      {description !== undefined && <p className="text-xs text-muted-foreground">{description}</p>}
      {children}
    </div>
  )
}
