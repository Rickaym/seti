import { createContext, useContext, useEffect, useRef } from 'react'

/** Shown only while the viewer header is wide; a narrow header has the action in its menu. */
export const WIDE_HEADER_ONLY = '@max-md/viewer:hidden'

/** Shown only while the viewer header is narrow, such as its menu of actions that did not fit. */
export const NARROW_HEADER_ONLY = '@md/viewer:hidden'

/** The viewer header's spot for a file's own actions, which nested views portal into. */
export const ViewerActions = createContext<HTMLElement | null>(null)

/** Gives the header's menu a reader of the open file's text; answers the withdrawal. */
type OfferCopy = (read: () => string) => () => void

export const ViewerCopy = createContext<OfferCopy | null>(null)

/** Offers the draft, else the loaded text, to the header's Copy contents once the text loads. */
export function useOfferCopy(draft: string | null, base: { text: string } | null): void {
  const offer = useContext(ViewerCopy)
  const latest = useRef('')
  const loaded = base !== null
  useEffect(() => {
    latest.current = draft ?? base?.text ?? ''
  })
  useEffect(() => (offer === null || !loaded ? undefined : offer(() => latest.current)), [offer, loaded])
}
