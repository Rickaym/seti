import { RotateCw } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { updateNow, updateOffer } from '@/lib/app-update'

const useOffered = () => useSyncExternalStore(updateOffer.subscribe, updateOffer.getSnapshot)

/** Shows while a new Seti build waits for a safe moment; clicking reloads into it now. */
export function UpdateItem() {
  const offered = useOffered()
  if (!offered) {
    return null
  }
  return (
    <StatusBarItem
      label="Update"
      name="Update"
      tooltip={
        <ItemHint title="A new version of Seti is ready">
          <span>
            Click to reload into it now. Seti also reloads by itself once you stop typing, close the dialog or leave the
            page; your unsent messages stay.
          </span>
        </ItemHint>
      }
      onClick={updateNow}
    >
      <RotateCw className="size-3.5" />
      <span>Update</span>
    </StatusBarItem>
  )
}

/** The phone strip's Update mark, so a page that hides the tab bar still offers the new build. */
export function StripUpdate() {
  const offered = useOffered()
  if (!offered) {
    return null
  }
  return (
    <button
      type="button"
      aria-label="Update"
      onClick={updateNow}
      className="focus-ring flex h-full min-w-11 shrink-0 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <RotateCw className="size-4" />
    </button>
  )
}
