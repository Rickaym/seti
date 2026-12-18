import { FILE_TEXT_MAX, isTextKind, kindByName, type FileMeta } from '@seti/shared'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { apiGet, errorText } from '@/api'
import { reportUsage } from '@/lib/usage-events'
import { FileImages } from '@/panels/files/FileImages'
import type { ViewerFile } from '@/panels/files/FileView'
import { ModOffNote } from '@/panels/files/ModOffNote'
import { TextFile } from '@/panels/files/TextFile'
import { ViewerHeader } from '@/panels/files/ViewerHeader'
import { Preview } from '@/panels/files/file-previews'
import { useFileViewer } from '@/panels/files/file-viewers'
import { filesPath, nameOf, rawUrl, type FileTarget } from '@/panels/files/files-api'
import { useFileWatch } from '@/panels/files/useFileWatch'
import { ViewerActions, ViewerCopy } from '@/panels/files/viewer-actions'

export interface OpenFile {
  target: FileTarget
  /** Not on disk yet: the user is writing a new text file. */
  creating: boolean
  /** The line to show first, from a text search. */
  line?: number | undefined
}

interface FileViewerProps {
  taskId: string
  file: OpenFile
  writable: boolean
  dotfiles: boolean
  /** The Files search while it is open: its bar under the header, and any results. */
  finding: ReactNode
  /** The search's results show in place of the file, which stays open behind them. */
  covered: boolean
  /** The frame's own control at the end of the header, such as Close Files. */
  end?: ReactNode
  onBack: () => void
  onCreated: () => void
}

/** The open file's text for the header's Copy contents, offered by the view that shows it. */
function useCopyReader() {
  const [copy, setCopy] = useState<(() => string) | null>(null)
  const offer = useCallback((read: () => string) => {
    setCopy(() => read)
    return () => {
      setCopy(null)
    }
  }, [])
  return { copy, offer }
}

/** Shown in the text view and editor rather than as a preview or a download. */
const editable = (meta: FileMeta) => isTextKind(meta.kind) && meta.size <= FILE_TEXT_MAX

function useMeta(taskId: string, target: FileTarget, dotfiles: boolean, creating: boolean) {
  const [meta, setMeta] = useState<FileMeta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => {
    setVersion((n) => n + 1)
  }, [])

  useEffect(() => {
    if (creating) {
      return undefined
    }
    let live = true
    apiGet<FileMeta>(filesPath(taskId, 'stat', { root: target.root, path: target.path, dotfiles })).then(
      (next) => {
        if (live) {
          setMeta(next)
          setError(null)
        }
      },
      (e: unknown) => {
        if (live) {
          setError(errorText(e))
        }
      },
    )
    return () => {
      live = false
    }
  }, [taskId, target.root, target.path, dotfiles, creating, version])

  const preview = meta !== null && !editable(meta)
  useFileWatch(preview ? { taskId, root: target.root, path: target.path, dotfiles } : null, (stamp) => {
    if (stamp?.exists === true && stamp.mtime !== (meta?.mtime ?? null)) {
      reload()
    }
  })
  return { meta, error, reload }
}

/** The open file as viewers get it, from its stat once loaded and from its name before. */
function viewerFileOf(
  place: { taskId: string; target: FileTarget },
  meta: FileMeta | null,
  line: number | undefined,
  raw: (download: boolean, preview?: boolean) => string,
): ViewerFile {
  const { taskId, target } = place
  return {
    name: nameOf(target.path),
    kind: meta?.kind ?? kindByName(target.path) ?? 'text',
    size: meta?.size ?? 0,
    mtime: meta?.mtime ?? '',
    url: raw(false),
    download: raw(true),
    page: raw(false, true),
    line: line ?? null,
    place: { agent: taskId, root: target.root, path: target.path },
  }
}

/** Reports each file opened once, by its kind and whether it opens as text; never its name. */
function useOpenedReport(meta: FileMeta | null, path: string): void {
  const reported = useRef<string | null>(null)
  useEffect(() => {
    if (meta !== null && reported.current !== path) {
      reported.current = path
      reportUsage('file_opened', { kind: meta.kind, editable: editable(meta) })
    }
  }, [meta, path])
}

/** One open file: its name and download, then a view that suits its kind. */
export function FileViewer(props: FileViewerProps) {
  const { taskId, file, writable, dotfiles, finding, covered, end, onBack, onCreated } = props
  const { target, creating } = file
  const [created] = useState(creating)
  const { meta, error, reload } = useMeta(taskId, target, dotfiles, creating)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  const { copy, offer } = useCopyReader()
  const raw = (download: boolean, preview = false) =>
    rawUrl(taskId, target, { dotfiles, download, preview, version: meta?.mtime })
  const shown = viewerFileOf({ taskId, target }, meta, file.line, raw)
  const { name, kind } = shown
  const viewer = useFileViewer(shown)
  const showText = created || (meta !== null && editable(meta))
  useOpenedReport(meta, target.path)
  let body = <p className="p-4 text-sm text-muted-foreground">Loading...</p>
  if (error !== null) {
    body = <p className="p-4 text-sm text-destructive">{error}</p>
  } else if (showText) {
    body = (
      <FileImages taskId={taskId} target={target} dotfiles={dotfiles}>
        <TextFile
          taskId={taskId}
          target={target}
          viewer={viewer}
          file={shown}
          markdown={kind === 'markdown'}
          creating={creating}
          writable={writable && (creating || meta?.writable === true)}
          dotfiles={dotfiles}
          actions={actions}
          onChanged={() => {
            reload()
            if (creating) {
              onCreated()
            }
          }}
        />
      </FileImages>
    )
  } else if (meta !== null) {
    body = <Preview meta={{ ...meta, kind }} viewer={viewer} file={shown} />
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-label={`File ${target.path}`} role="region">
      <ViewerHeader
        taskId={taskId}
        target={target}
        meta={meta}
        creating={creating}
        download={raw(true)}
        copy={copy}
        actionsRef={setActions}
        onBack={onBack}
        end={end}
      />
      {finding}
      <div className={covered ? 'hidden' : 'contents'}>
        {meta !== null && viewer === undefined && <ModOffNote file={{ name, kind }} />}
        <ViewerCopy.Provider value={offer}>
          <ViewerActions.Provider value={actions}>{body}</ViewerActions.Provider>
        </ViewerCopy.Provider>
      </div>
    </div>
  )
}
