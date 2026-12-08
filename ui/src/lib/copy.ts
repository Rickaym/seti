import { toast } from '@/lib/toast'

/** Puts `text` on the clipboard and says so, naming it as `what`; true once it is there. */
export async function copyText(text: string, what: string, quiet = false): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    toast.error('Copy failed; select the text instead')
    return false
  }
  if (!quiet) {
    toast.success(`${what} copied`, { phoneQuiet: true })
  }
  return true
}
