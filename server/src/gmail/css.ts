/** Which CSS a fragment may keep: the quote and signature look as sent, new text stays plain. */
export type CssMode = 'quoted' | 'plain'

/** Properties new text keeps: none can hide, recolour, resize or move text. */
const PLAIN = new Set(
  (
    'font-weight font-style text-decoration text-align vertical-align direction white-space list-style-type ' +
    'border border-top border-right border-bottom border-left border-style border-width border-collapse ' +
    'padding padding-top padding-right padding-bottom padding-left ' +
    'margin margin-top margin-right margin-bottom margin-left'
  ).split(' '),
)
/** Properties a quoted original or the user's signature keeps, beyond the plain ones. */
const QUOTED = new Set([
  ...PLAIN,
  ...(
    'color background-color font font-family font-size font-variant text-transform text-indent ' +
    'letter-spacing line-height word-break word-wrap overflow-wrap border-color border-radius ' +
    'border-top-color border-right-color border-bottom-color border-left-color border-spacing ' +
    'width height max-width min-width min-height display table-layout'
  ).split(' '),
])
const DISPLAY = new Set(['block', 'inline', 'inline-block', 'none', 'table', 'table-row', 'table-cell', 'list-item'])
/** Values of words, numbers, colours and quoted font names; the colour functions alone. */
const COLOUR_FUNCTION = /(?:rgba?|hsla?)\([\d\s.,%/]*\)/gi
const VALUE = /^[#\w\s.,%'"!/+-]*$/
const LENGTH = /(\d{1,9})(?:\.\d{1,9})?px/g
const MAX_PX = 2000

const tooWide = (value: string) => [...value.matchAll(LENGTH)].some((match) => Number(match[1]) > MAX_PX)

/** Whether a declaration's value is safe for its property: no functions but colours, no tricks. */
function safeValue(property: string, value: string): boolean {
  if (!VALUE.test(value.replace(COLOUR_FUNCTION, '')) || /expression|javascript|image-set/i.test(value)) {
    return false
  }
  if (property.startsWith('margin') && /(?:^|\s)-/.test(value)) {
    return false
  }
  if (property === 'display') {
    return DISPLAY.has(value.toLowerCase())
  }
  return !/width|height/.test(property) || !tooWide(value)
}

/** A style attribute with only the declarations its mode allows; '' when none remain. */
export function safeStyle(style: string, mode: CssMode): string {
  const allowed = mode === 'plain' ? PLAIN : QUOTED
  return style
    .split(';')
    .flatMap((rule) => {
      const at = rule.indexOf(':')
      const property = rule.slice(0, at).trim().toLowerCase()
      const value = rule.slice(at + 1).trim()
      return at > 0 && allowed.has(property) && value !== '' && safeValue(property, value)
        ? [`${property}:${value}`]
        : []
    })
    .join(';')
}
