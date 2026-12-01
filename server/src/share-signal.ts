/** Tells the file follower that a share changed, without the share service importing it. */
let listener: ((id: string) => void) | null = null

export const shareSignal = {
  listen: (next: ((id: string) => void) | null): void => {
    listener = next
  },
  changed: (id: string): void => {
    listener?.(id)
  },
}
