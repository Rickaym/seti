/**
 * What a name a person or a device chose may not hold: control characters, line separators, and
 * zero-width or direction marks, which could make a notice about it read as something else.
 */
const UNSEEN =
  /[\p{Cc}\u2028\u2029\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u061C\uFEFF\u00AD\u180E\u115F\u1160\u3164\uFFA0]|\u034F/u

export const PLAIN_NAME_REFUSAL = 'Names cannot hold control, invisible or direction characters'

/** True for a name with nothing hidden in it. */
export const isPlainName = (name: string): boolean => !UNSEEN.test(name)
