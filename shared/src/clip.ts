/** The text cut to `max` characters, ending in `...` when it was longer. */
export const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 3)}...`)
