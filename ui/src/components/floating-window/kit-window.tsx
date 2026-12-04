import type { ModKit } from '@seti/mod-api'
import { FloatingWindow } from './FloatingWindow'
import { WindowPlace } from './window-place'

/** The kit's window: drawn only for a place the kit made, which keeps where it sits. */
export const KitFloatingWindow: ModKit['FloatingWindow'] = ({ place, ...props }) =>
  place instanceof WindowPlace ? <FloatingWindow place={place} {...props} /> : null
