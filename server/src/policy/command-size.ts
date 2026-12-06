/** A shell line over this many bytes is not parsed at all; a real command is far shorter. */
export const MAX_COMMAND_BYTES = 64 * 1024
/** Nor is one over this many words, split at whitespace. */
export const MAX_COMMAND_WORDS = 10_000

export const TOO_LONG = 'Command too long to read'

/** Whether a shell line is over the size Seti reads, so no rule and no reader looks inside it. */
export function tooLong(command: string): boolean {
  if (command.length > MAX_COMMAND_BYTES || Buffer.byteLength(command) > MAX_COMMAND_BYTES) {
    return true
  }
  const gaps = /\s+/g
  let words = 1
  while (gaps.exec(command) !== null) {
    words += 1
    if (words > MAX_COMMAND_WORDS) {
      return true
    }
  }
  return false
}
