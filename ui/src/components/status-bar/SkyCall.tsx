import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EaItem } from '@/components/ea/EaItem'
import { useAutoJoinStatus, useEaCall } from '@/components/ea/call-context'
import { callActive } from '@/components/ea/call-state'
import { Item } from '@/components/status-bar/StatusBar'
import { useEaBox } from '@/components/status-bar/ea-box'
import { AtFoot } from '@/components/status-bar/tone'

/** Whether the EA belongs in the sky: a call is on, starting, or waits for a click to listen. */
function useCallInSky(): boolean {
  const call = useEaCall()
  const joining = useAutoJoinStatus() === 'needs-gesture'
  return callActive(call.phase) || joining || call.audioBlocked
}

/**
 * The EA item, kept mounted here for its call shortcut, palette command and toasts. It shows in
 * the sky during a call; between calls its element moves into the box the Status section lends,
 * so it never mounts twice and its state survives the move.
 */
export function SkyCall() {
  const live = useCallInSky()
  const box = useEaBox()
  const slot = useRef<HTMLDivElement>(null)
  const [node] = useState(() => {
    const element = document.createElement('div')
    element.className = 'contents'
    return element
  })
  const inSky = live || box === null
  useLayoutEffect(() => {
    const home = inSky ? slot.current : box
    home?.append(node)
    return () => {
      node.remove()
    }
  }, [inSky, box, node])
  return (
    <>
      <div ref={slot} data-slot="sky-call" hidden={!live} className="flex shrink-0 items-stretch" />
      {createPortal(
        <AtFoot value={!inSky}>
          <Item name="EA">
            <EaItem />
          </Item>
        </AtFoot>,
        node,
      )}
    </>
  )
}
