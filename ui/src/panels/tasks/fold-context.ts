import { createContext } from 'react'

/** Lets an opening fold keep the chat where it is, so its top stays put while it grows. */
export const KeepViewContext = createContext<(() => void) | null>(null)
