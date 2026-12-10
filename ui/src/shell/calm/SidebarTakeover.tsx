import { useLayoutEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { setTakeover, useTakeover } from './takeover'

/**
 * Puts an area's list in the Calm sidebar in place of its usual content, under a Back row named
 * `title` that ends with `actions`, while mounted. The page itself fills the main area.
 */
export function SidebarTakeover({
  title,
  actions,
  children,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
}) {
  const { slot, actions: end } = useTakeover()
  useLayoutEffect(() => {
    setTakeover({ title })
    return () => {
      setTakeover({ title: null })
    }
  }, [title])
  return (
    <>
      {slot !== null && createPortal(children, slot)}
      {end !== null && actions !== undefined && createPortal(actions, end)}
    </>
  )
}
