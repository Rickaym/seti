import type { ReactNode } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { useStatusItems } from '@/components/status-bar/items'

/** One item, so a crash in it leaves a reload button in its slot and the rest of the bar works. */
export function Item({ name, children }: { name: string; children: ReactNode }) {
  return (
    <ErrorBoundary kind="item" name={name}>
      {children}
    </ErrorBoundary>
  )
}

/** Every registered item of one slot, each in its own error boundary. */
export function SlotItems({ slot }: { slot: 'work' | 'account' | 'health' }) {
  return (
    <>
      {useStatusItems(slot).map(({ key, name, view: View }) => (
        <Item key={key} name={name}>
          <View />
        </Item>
      ))}
    </>
  )
}
