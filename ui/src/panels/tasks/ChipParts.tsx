import { File, FileCode, FileText } from 'lucide-react'
import type { DraftAttachment } from '@/lib/attachments'
import { cn } from '@/lib/utils'

export function KindIcon({ kind, type }: { kind: DraftAttachment['kind']; type: string }) {
  const textIcon = type === 'Text' ? FileText : FileCode
  const Icon = kind === 'text' ? textIcon : File
  return <Icon className="ml-1.5 size-3.5 shrink-0 text-muted-foreground" />
}

export function Thumb({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return <img src={src} alt={alt} className={cn('size-8 shrink-0 border-r border-border object-cover', className)} />
}
