import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/** The type steps and corner radii from App.css, so a step replaces another of its kind. */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['meta', 'ui', 'prose', 'subheading', 'heading', 'display'],
      radius: ['chip', 'control', 'field', 'panel', 'card'],
      container: ['reading'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
