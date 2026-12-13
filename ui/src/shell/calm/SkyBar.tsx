import { Wordmark } from '@/components/Wordmark'
import { SkyArea, WideSkyArea } from '@/components/sky/SkyArea'
import { SkyStatus } from '@/components/status-bar/SkyStatus'

/**
 * The frame's top edge on wide screens: the sky runs its whole width, under the wordmark at the
 * left and the day in words and needs you at the right.
 */
export function SkyBar() {
  return (
    <header
      data-slot="app-header"
      className="relative flex h-12 shrink-0 items-stretch border-b border-border bg-sidebar text-meta select-none"
    >
      <WideSkyArea
        start={
          <div className="flex items-center pr-3 pl-5">
            <Wordmark />
          </div>
        }
        end={<SkyStatus phone={false} />}
      />
    </header>
  )
}

/** The frame's top strip on phones, 48px tall: the sky, then needs you; gone while sideways. */
export function SkyStrip() {
  return (
    <header
      data-slot="app-header"
      className="flex h-[calc(3rem+env(safe-area-inset-top))] shrink-0 items-stretch border-b border-border bg-sidebar pt-[env(safe-area-inset-top)] text-meta select-none typing:hidden sideways:hidden"
    >
      <SkyArea />
      <SkyStatus phone />
    </header>
  )
}
