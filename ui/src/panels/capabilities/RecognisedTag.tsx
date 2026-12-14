import { isModService, recognitionOf, type MessagingService, type ModService, type RecognisedAs } from '@seti/shared'
import { Blocks, Hash, Mail, MessageCircle, Puzzle, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'

const ICONS: Record<Exclude<MessagingService, ModService> | 'generic', LucideIcon> = {
  slack: Hash,
  'slack-client': Hash,
  gmail: Mail,
  whatsapp: MessageCircle,
  'marked-slack': Hash,
  'marked-mail': Mail,
  'marked-whatsapp': MessageCircle,
  generic: Blocks,
}

/** What Seti recognises a server as, quietly, with what that brings or why not in its tooltip. */
export function RecognisedTag({
  recognised,
  note,
}: {
  recognised: RecognisedAs | undefined
  note?: string | undefined
}) {
  if (recognised === undefined) {
    return null
  }
  const { label, brings } = recognitionOf(recognised)
  const Icon = isModService(recognised) ? Puzzle : ICONS[recognised ?? 'generic']
  return (
    <Hint text={note ?? brings}>
      <span
        data-testid="mcp-recognised"
        className="flex shrink-0 items-center gap-1 text-meta whitespace-nowrap text-muted-foreground"
      >
        <Icon className="size-3.5" aria-hidden />
        {label}
      </span>
    </Hint>
  )
}
