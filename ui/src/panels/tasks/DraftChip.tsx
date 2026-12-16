import { attachmentDetail } from '@seti/shared'
import { RotateCw, TextCursorInput, X } from 'lucide-react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { uploadingText, type Attachments } from '@/hooks/useAttachments'
import { stagedUrl, type DraftAttachment } from '@/lib/attachments'
import { toast } from '@/lib/toast'
import { percentOf, sentOf } from '@/lib/upload-state'
import { cn } from '@/lib/utils'
import { ChipName } from '@/panels/tasks/ChipName'
import { KindIcon, Thumb } from '@/panels/tasks/ChipParts'
import { UploadStatus } from '@/panels/tasks/UploadStatus'
import { CHIP, TOUCH_BUTTON } from '@/panels/tasks/chip-style'
import { AttachmentMarkup } from '@/panels/tasks/markup/MarkupButton'

const SHOWN_IMAGE = /^image\/(png|jpeg|gif|webp)$/

function chipPreview(item: DraftAttachment): string | null {
  if (item.kind !== 'image') {
    return null
  }
  const staged = item.staged !== null && SHOWN_IMAGE.test(item.staged.mime) ? stagedUrl(item.staged.id) : null
  return item.preview ?? staged
}

const BORDERS = { uploading: '', stalled: 'border-warning', failed: 'border-destructive' }

function DraftChip({ item, attachments }: { item: DraftAttachment; attachments: Attachments }) {
  const preview = chipPreview(item)
  const upload = attachments.uploads.get(item.key)
  const again = upload?.phase === 'stalled' || (upload?.phase === 'failed' && upload.failure.retry)
  return (
    <li
      className={cn(
        CHIP,
        'relative pointer-coarse:h-11',
        upload !== undefined && ['max-w-full', BORDERS[upload.phase]],
      )}
      aria-label={item.name}
    >
      {preview === null ? (
        <KindIcon kind={item.kind} type={item.type} />
      ) : (
        <Thumb src={preview} alt={item.name} className="pointer-coarse:size-11" />
      )}
      <ChipName item={item} attachments={attachments} shrink={upload !== undefined} />
      {upload === undefined ? (
        <span className="min-w-0 truncate text-muted-foreground">{item.staged !== null && attachmentDetail(item)}</span>
      ) : (
        <UploadStatus name={item.name} upload={upload} />
      )}
      {again && (
        <Hint text="Send the file again from the start">
          <Button
            variant="ghost"
            size="xs"
            aria-label={`Retry ${item.name}`}
            className={cn('px-1', TOUCH_BUTTON)}
            onClick={() => {
              attachments.retry(item.key)
            }}
          >
            <RotateCw />
            Retry
          </Button>
        </Hint>
      )}
      <AttachmentMarkup item={item} src={preview} attachments={attachments} className={TOUCH_BUTTON} />
      {item.staged?.source === 'paste' && (
        <Hint text="Put the text back into the message">
          <Button
            variant="ghost"
            size="xs"
            aria-label={`Inline ${item.name}`}
            className={cn('px-1', TOUCH_BUTTON)}
            onClick={() => {
              attachments.inline(item.key).catch((e: unknown) => {
                toast.error(errorText(e))
              })
            }}
          >
            <TextCursorInput />
            Inline
          </Button>
        </Hint>
      )}
      <Hint text={upload?.phase === 'uploading' ? 'Cancel the upload' : 'Drop the file'}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Drop ${item.name}`}
          className={TOUCH_BUTTON}
          onClick={() => {
            attachments.drop(item.key)
          }}
        >
          <X />
        </Button>
      </Hint>
    </li>
  )
}

/** The draft's files as chips, with the progress of those still uploading. */
export function DraftAttachments({ attachments }: { attachments: Attachments }) {
  if (attachments.items.length === 0) {
    return null
  }
  const { overall } = attachments
  const moving = attachments.items.filter(
    (item) => item.staged === null && attachments.uploads.get(item.key)?.phase !== 'failed',
  )
  return (
    <>
      <ul aria-label="Attachments" className="flex flex-wrap gap-1.5">
        {attachments.items.map((item) => (
          <DraftChip key={item.key} item={item} attachments={attachments} />
        ))}
      </ul>
      {overall !== null && (
        <Progress
          value={percentOf(overall)}
          aria-label={uploadingText(moving.length)}
          aria-valuetext={`${String(percentOf(overall))}%, ${sentOf(overall)}`}
          className={moving.length > 1 ? 'h-0.5' : 'sr-only'}
        />
      )}
    </>
  )
}
