import { createLentSlot } from '@/lib/lent-slot'

/**
 * The box where the EA item sits between calls: the Status section's, at the sidebar's foot or
 * under More. The section lends it as a ref; the sky keeps the item itself.
 */
const eaBox = createLentSlot()

export const { lend: lendEaBox, useSlot: useEaBox } = eaBox
