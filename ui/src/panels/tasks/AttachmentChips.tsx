import { attachmentDetail, type PromptAttachment } from '@seti/shared'
import { Paperclip } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { DraftAttachment } from '@/lib/attachments'
import { cn } from '@/lib/utils'
import { FileRefText } from '@/panels/files/FileRefText'
import { useFileLinks, useResolvedPath } from '@/panels/files/file-links'
import { rawUrl } from '@/panels/files/files-api'
import { KindIcon, Thumb } from '@/panels/tasks/ChipParts'
import { CHIP } from '@/panels/tasks/chip-style'

/** Opens the file picker; phones offer the camera and photos there too. */
export function AttachButton({ onFiles, disabled = false }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Attach files"
        onChange={(e) => {
          const field = e.currentTarget
          onFiles([...(field.files ?? [])])
          field.value = ''
        }}
      />
      <Hint text="Attach files; you can also paste or drop them">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Attach"
          disabled={disabled}
          className="shrink-0 pointer-coarse:size-10"
          onClick={() => input.current?.click()}
        >
          <Paperclip />
        </Button>
      </Hint>
    </>
  )
}

/** A file sent with a prompt; opens in Files once the server finds it there. */
function SentChip({ taskId, file }: { taskId: string; file: PromptAttachment }) {
  const links = useFileLinks()
  const found = useResolvedPath(file.path)
  const thumb = file.kind === 'image' && found !== null ? rawUrl(taskId, found, { dotfiles: false }) : null
  const body = (
    <>
      {thumb === null ? <KindIcon kind={file.kind} type={file.type} /> : <Thumb src={thumb} alt={file.name} />}
      <span className="max-w-40 shrink-0 truncate font-medium">{file.name}</span>
      <span className="min-w-0 truncate pr-1 text-muted-foreground">{attachmentDetail(file)}</span>
    </>
  )
  if (links === null || found === null) {
    return (
      <Hint slow text={file.path}>
        <span className={cn(CHIP, 'inline-flex align-middle')}>{body}</span>
      </Hint>
    )
  }
  return (
    <Hint text={`Open ${file.path} in Files`}>
      <button
        type="button"
        data-file-link={found.path}
        className={cn(CHIP, 'inline-flex cursor-pointer align-middle hover:bg-accent pointer-coarse:h-11')}
        onClick={() => {
          links.open(found)
        }}
      >
        {body}
      </button>
    </Hint>
  )
}

/** A prompt's text with each file reference shown as its chip. */
export function PromptText({
  taskId,
  text,
  files,
}: {
  taskId: string
  text: string
  files: readonly PromptAttachment[]
}) {
  const parts: ReactNode[] = []
  let rest = text
  for (const file of files) {
    const at = rest.indexOf(file.reference)
    if (at < 0) {
      continue
    }
    parts.push(
      <FileRefText key={`text-${file.path}`} text={rest.slice(0, at)} first={parts.length === 0} last={false} />,
      <SentChip key={file.path} taskId={taskId} file={file} />,
    )
    rest = rest.slice(at + file.reference.length)
  }
  parts.push(<FileRefText key="text-end" text={rest} first={parts.length === 0} last />)
  return <>{parts}</>
}

/** A draft file in a message not yet sent; it opens nowhere until the server places it. */
function PendingChip({ item }: { item: DraftAttachment }) {
  return (
    <Hint slow text={item.name}>
      <span className={cn(CHIP, 'inline-flex align-middle')}>
        <KindIcon kind={item.kind} type={item.type} />
        <span className="max-w-40 shrink-0 truncate font-medium">{item.name}</span>
        <span className="min-w-0 truncate pr-1 text-muted-foreground">{attachmentDetail(item)}</span>
      </span>
    </Hint>
  )
}

/** A pending message's text with each file token shown as its chip. */
export function PendingText({ text, files }: { text: string; files: readonly DraftAttachment[] }) {
  const parts: ReactNode[] = []
  let rest = text
  for (const file of files) {
    const at = rest.indexOf(file.token)
    if (at < 0) {
      continue
    }
    parts.push(
      <FileRefText key={`text-${file.key}`} text={rest.slice(0, at)} first={parts.length === 0} last={false} />,
      <PendingChip key={file.key} item={file} />,
    )
    rest = rest.slice(at + file.token.length)
  }
  parts.push(<FileRefText key="text-end" text={rest} first={parts.length === 0} last />)
  return <>{parts}</>
}
