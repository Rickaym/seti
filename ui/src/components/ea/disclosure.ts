/** Why the EA details show: keyboard focus is in the item, or a click opened them. */
export interface Disclosure {
  focused: boolean
  pinned: boolean
}

export type DisclosureEvent = { type: 'focus'; inside: boolean } | { type: 'toggle' } | { type: 'dismiss' }

export const closedDisclosure: Disclosure = { focused: false, pinned: false }

export const isOpen = ({ focused, pinned }: Disclosure) => focused || pinned

/** A click closes whatever holds the details open. */
export function disclosureReducer(state: Disclosure, event: DisclosureEvent): Disclosure {
  switch (event.type) {
    case 'focus':
      return state.focused === event.inside ? state : { ...state, focused: event.inside }
    case 'toggle':
      return isOpen(state) ? closedDisclosure : { ...state, pinned: true }
    case 'dismiss':
      return isOpen(state) ? closedDisclosure : state
  }
}
