import { toast } from '@/lib/toast'

/** Writes `text`, with `html` beside it where the browser takes both flavours at once. */
async function write(text: string, html: string | undefined): Promise<void> {
  if (html === undefined || typeof ClipboardItem === 'undefined') {
    await navigator.clipboard.writeText(text)
    return
  }
  const item = new ClipboardItem({
    'text/plain': new Blob([text], { type: 'text/plain' }),
    'text/html': new Blob([html], { type: 'text/html' }),
  })
  await navigator.clipboard.write([item])
}

/**
 * Puts `text` on the clipboard, and `html` as its rich flavour when given, and says so, naming it
 * as `what`; true once it is there.
 */
export async function copyText(text: string, what: string, quiet = false, html?: string): Promise<boolean> {
  try {
    await write(text, html)
  } catch {
    toast.error('Copy failed; select the text instead')
    return false
  }
  if (!quiet) {
    toast.success(`${what} copied`, { phoneQuiet: true })
  }
  return true
}
