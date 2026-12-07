/** The text on one line: every run of whitespace, line breaks included, as one space, trimmed. */
export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
