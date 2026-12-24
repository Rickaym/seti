import type { RequestPlain } from '@seti/shared'

/** The most a clamped message shows before More: three lines or about that many characters. */
const CLAMP_LINES = 3
const CLAMP_CHARS = 180

/** Whether a notification cuts this message short, so the user must open it to read all of it. */
export const messageClamps = (text: string) => text.split('\n').length > CLAMP_LINES || text.length > CLAMP_CHARS

/** Whether Seti's words say it does not recognise the call's server, a routine line. */
export const saysUnrecognised = (plain: RequestPlain | null): boolean =>
  plain?.reading === undefined && plain?.unrecognised === true && !plain.quick
