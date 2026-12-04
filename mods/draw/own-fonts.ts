/** The list's sources, split at the commas outside parentheses. */
function sourcesOf(list: string): string[] {
  const sources: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < list.length; i += 1) {
    const char = list[i]
    depth += char === '(' ? 1 : 0
    depth -= char === ')' ? 1 : 0
    if (char === ',' && depth === 0) {
      sources.push(list.slice(from, i).trim())
      from = i + 1
    }
  }
  return [...sources, list.slice(from).trim()]
}

/** The address in a `url(...)` source, without quotes, or null for any other source. */
function urlOf(source: string): string | null {
  if (!source.startsWith('url(')) {
    return null
  }
  const inner = source.slice('url('.length, source.indexOf(')')).trim()
  const quoted = inner.startsWith('"') || inner.startsWith("'")
  return quoted ? inner.slice(1, -1) : inner
}

/**
 * The sources of a FontFace on this page's own origin. Seti's policy refuses fonts from anywhere
 * else, so a list that names a CDN copy too keeps only the copy Seti serves.
 */
export function ownSources(sources: string, origin: string): string {
  const kept = sourcesOf(sources).filter((source) => {
    const url = urlOf(source)
    return url === null || url.startsWith('data:') || new URL(url, origin).origin === origin
  })
  return kept.length === 0 ? sources : kept.join(', ')
}

/** Makes FontFace drop sources from other origins while the mod runs; answers the undo. */
export function ownFontsOnly(): () => void {
  const Native = window.FontFace
  const origin = window.location.origin
  class OwnFontFace extends Native {
    constructor(family: string, source: string | BufferSource, descriptors?: FontFaceDescriptors) {
      super(family, typeof source === 'string' ? ownSources(source, origin) : source, descriptors)
    }
  }
  window.FontFace = OwnFontFace
  return () => {
    if (window.FontFace === OwnFontFace) {
      window.FontFace = Native
    }
  }
}
