import { REMOTE_IMAGE_TYPES, type RemoteImage as Fetched } from '@seti/shared'
import { ImageIcon, LoaderCircle } from 'lucide-react'
import { useContext, useState, type ComponentProps, type MouseEvent } from 'react'
import type { ExtraProps } from 'react-markdown'
import { apiPost } from '@/api'
import { Hint } from '@/components/Hint'
import { INLINE_CHIP } from '@/components/links/inline-chip'
import { imageOrigin, MarkdownImagesContext } from '@/components/markdown-images'
import { useBusy } from '@/hooks/useBusy'
import { cn } from '@/lib/utils'

const IMAGE = 'inline h-auto max-w-full'
const CHIP = cn(
  INLINE_CHIP,
  'cursor-pointer border-border bg-muted text-muted-foreground hover:border-foreground/30 hover:text-foreground',
)
const BASE64 = /^[A-Za-z0-9+/]+=*$/
const KEPT = 30

/** Images the user loaded this visit, by address, so a chat drawn again shows them at once. */
const loaded = new Map<string, string>()

function remember(url: string, src: string): void {
  loaded.set(url, src)
  for (const old of [...loaded.keys()].slice(0, Math.max(0, loaded.size - KEPT))) {
    loaded.delete(old)
  }
}

/** The fetched image as a data URL, or null when its answer is not one of the image types. */
function dataUrl(image: Fetched): string | null {
  const known = REMOTE_IMAGE_TYPES.some((type) => type === image.type)
  return known && BASE64.test(image.base64) ? `data:${image.type};base64,${image.base64}` : null
}

/**
 * An image outside Seti, drawn as a chip naming its host until the user clicks it; Seti then
 * fetches that one image, so the browser never asks the host itself. A click on a chip inside a
 * link loads the image and does not follow the link.
 */
function RemoteImage({ url, host, alt }: { url: string; host: string; alt: string }) {
  const [shown, setShown] = useState(() => loaded.get(url) ?? null)
  const { busy, run } = useBusy()
  if (shown !== null) {
    return <img src={shown} alt={alt} className={IMAGE} data-remote-image={host} />
  }
  const load = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    void run(async () => {
      const src = dataUrl(await apiPost<Fetched>('/remote-images', { url }))
      if (src === null) {
        throw new Error(`${host} did not send an image Seti shows`)
      }
      remember(url, src)
      setShown(src)
    })
  }
  const hint = (
    <span className="block max-w-72 space-y-1">
      {alt !== '' && <span className="block font-medium break-words">{alt}</span>}
      <span className="block">Image from {host}, not loaded. Click to load it through Seti.</span>
    </span>
  )
  return (
    <Hint text={hint}>
      <button
        type="button"
        onClick={load}
        aria-busy={busy}
        aria-label={`Load image from ${host}`}
        data-remote-image-chip={host}
        className={CHIP}
      >
        {busy ? (
          <LoaderCircle className="size-[1.1em] shrink-0 animate-spin" aria-hidden />
        ) : (
          <ImageIcon className="size-[1.1em] shrink-0" aria-hidden />
        )}
        <span className="min-w-0 truncate">{host}</span>
      </button>
    </Hint>
  )
}

/**
 * An image in Markdown: Seti's own images, data images and images of the file being read load;
 * an image from anywhere else waits for the user's click; any other source shows its alt text.
 */
export function MarkdownImage({ node: _node, src, alt, ...props }: ComponentProps<'img'> & ExtraProps) {
  const source = useContext(MarkdownImagesContext)
  const given = typeof src === 'string' ? src : ''
  const origin = imageOrigin(source?.(given) ?? given, location.href)
  if (origin.kind === 'own') {
    return <img {...props} src={origin.src} alt={alt ?? ''} loading="lazy" className={IMAGE} />
  }
  if (origin.kind === 'remote') {
    return <RemoteImage url={origin.url} host={origin.host} alt={alt ?? ''} />
  }
  return alt === undefined || alt === '' ? null : <span>{alt}</span>
}
