import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/** The Calm type steps from App.css, so a step replaces another size instead of a colour. */
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['micro', 'meta', 'ui', 'prose', 'subheading', 'heading', 'display'] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
