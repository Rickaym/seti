import { CopyButton } from '@/components/CopyButton'

/** The kit's copy button, which a mod names by what it copies, such as "Update command". */
export function KitCopyButton({ text, label }: { text: string; label: string }) {
  return <CopyButton text={text} label={`Copy ${label.toLowerCase()}`} />
}
