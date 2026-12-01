import type { ShareDiagramInput, ShareScanRefusal } from '@seti/shared'
import { sandboxContext } from './session-options.js'
import { type Snapshot } from './share-files.js'
import { sizeLabel } from './share-page.js'
import { renderCard } from './share-preview/card.js'
import { renderPreview } from './share-preview/render.js'
import { sandboxPolicy } from './store/sandbox.js'
import type { ShareContent } from './store/shares.js'
import { fileRules, taskRoots, type FileContext } from './task-files.js'
import { requireTask } from './tasks.js'

/** Refused with the secret scan's findings; the caller may share anyway by allowing them. */
export class ShareScanError extends Error {
  readonly body: ShareScanRefusal

  constructor(snapshot: Snapshot) {
    super(findingsDetail(snapshot))
    this.body = { error: { title: 'Secrets found', detail: this.message }, findings: snapshot.findings }
  }
}

/** The scan's findings in one line: the file and the lines, never what is on them. */
export function findingsDetail(snapshot: Pick<Snapshot, 'rel' | 'findings'>): string {
  const lines = [...new Set(snapshot.findings.map((finding) => finding.line))]
  return `${snapshot.rel} looks like it holds secrets on line ${lines.join(', ')}`
}

/** Whether the snapshot goes out with findings; refused when it has some the caller did not allow. */
export function checked(snapshot: Snapshot, allowFindings: boolean): boolean {
  if (snapshot.findings.length > 0 && !allowFindings) {
    throw new ShareScanError(snapshot)
  }
  return snapshot.findings.length > 0
}

export async function fileContext(taskId: string): Promise<FileContext> {
  const task = await requireTask(taskId)
  const rules = fileRules(task.id, await sandboxPolicy.get(), sandboxContext())
  return { task, rules, roots: taskRoots(task, rules) }
}

/** A thumbnail larger than this is left off the link card rather than decoded for it. */
const THUMB_MAX = 4 * 1024 * 1024

/** Renders the page, its images and the link card, once, for the share tables to serve. */
export async function renderShare(snapshot: Snapshot, diagrams: readonly ShareDiagramInput[]): Promise<ShareContent> {
  const preview = await renderPreview({ ...snapshot, diagrams })
  const thumb = preview.thumb !== null && preview.thumb.bytes.length <= THUMB_MAX ? preview.thumb : null
  const card = await renderCard({
    name: snapshot.name,
    detail: `${preview.label}, ${sizeLabel(snapshot.content.length)}`,
    thumb,
    play: snapshot.kind === 'video' && thumb !== null,
  })
  if (typeof card === 'string') {
    process.stderr.write(`share: no link card for ${snapshot.rel}: ${card}\n`)
  }
  return {
    content: snapshot.content,
    sha256: snapshot.sha256,
    page: preview.body,
    assets: snapshot.assets,
    images: preview.images.map((image) => ({ mime: image.mime, bytes: image.bytes })),
    image_key: preview.imageKey,
    preview_label: preview.label,
    preview_note: preview.note,
    preview_error: preview.error,
    card: typeof card === 'string' ? null : card,
  }
}
