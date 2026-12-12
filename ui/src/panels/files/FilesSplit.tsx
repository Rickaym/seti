import { FolderOpen } from 'lucide-react'
import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ToggleButton } from '@/components/ToggleButton'
import { ResizablePane } from '@/components/resize/ResizablePane'
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss'
import { PANES } from '@/lib/pane-size'
import { FileLinksContext } from '@/panels/files/file-links'
import { useFilesDock, type FilesDock } from '@/panels/files/files-dock'
import type { FilesPane } from '@/panels/files/useFilesPane'
import { RequestsDrawer } from '@/panels/requests/RequestsDrawer'
import type { RequestsPane } from '@/panels/requests/useRequestsPane'

const FilesPanel = lazy(async () => import('@/panels/files/FilesPanel').then((m) => ({ default: m.FilesPanel })))

interface FilesSplitProps {
  taskId: string
  pane: FilesPane
  /** The agent's Requests drawer, which holds the side pane instead of Files while open. */
  requests?: RequestsPane
  readOnly: boolean
  /** The Calm right panel holds Files and Requests, so no side pane opens here. */
  panelled?: boolean
  children: ReactNode
}

type SideProps = Omit<FilesSplitProps, 'children' | 'panelled'>

const requestsOpen = (requests: RequestsPane | undefined) => requests?.open === true

/** The agent's Files panel while it is open; `framed` leaves its close to the frame around it. */
export function FilesBody({
  taskId,
  pane,
  readOnly,
  framed = false,
}: Omit<SideProps, 'requests'> & { framed?: boolean }) {
  if (pane.request === null) {
    return null
  }
  return (
    <ErrorBoundary name="Files" resetKey={taskId}>
      <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading files...</p>}>
        <FilesPanel
          taskId={taskId}
          request={pane.request}
          readOnly={readOnly}
          onClose={framed ? undefined : pane.close}
        />
      </Suspense>
    </ErrorBoundary>
  )
}

function SideBody({ requests, ...props }: SideProps) {
  if (requests?.open === true) {
    return <RequestsDrawer taskId={props.taskId} onClose={requests.close} />
  }
  return <FilesBody {...props} />
}

/** In a frame under a Files dock, Files and Requests open in that dock, one agent's at a time. */
function DockedSide({ dock, ...props }: SideProps & { dock: FilesDock }) {
  const { taskId, pane, requests } = props
  const asking = requestsOpen(requests)
  const open = pane.request !== null || asking
  const { claim, release, owner } = dock
  useEffect(() => {
    if (!open) {
      return undefined
    }
    claim(taskId)
    return () => {
      release(taskId)
    }
  }, [open, taskId, claim, release])
  const taken = owner !== null && owner !== taskId
  const { close, setOpen } = pane
  const closeRequests = requests?.close
  useEffect(() => {
    if (taken) {
      close()
      closeRequests?.()
    }
  }, [taken, close, closeRequests])
  useOutsideDismiss(open && !asking && owner === taskId, {
    inside: () => dock.element?.closest('[data-files-dock]') ?? null,
    state: pane.request,
    onDismiss: () => {
      setOpen(false)
    },
  })
  if (!open || owner !== taskId || dock.element === null) {
    return null
  }
  return createPortal(<SideBody {...props} />, dock.element)
}

/**
 * The agent's page beside its side pane, which shows Files or the agent's Requests, one at a
 * time; below md the pane covers the screen while open.
 */
export function FilesSplit({ children, panelled = false, ...props }: FilesSplitProps) {
  const { pane, requests } = props
  const dock = useFilesDock()
  const side = !panelled
  return (
    <FileLinksContext.Provider value={pane.links}>
      <div className="flex h-full min-h-0">
        {children}
        {side && dock !== null && <DockedSide dock={dock} {...props} />}
        {side && dock === null && (pane.request !== null || requestsOpen(requests)) && (
          <ResizablePane
            spec={PANES.files}
            side="end"
            label={requestsOpen(requests) ? 'Resize requests' : 'Resize files'}
            className="border-l border-border max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full max-md:max-w-none max-md:border-l-0 max-md:pt-[env(safe-area-inset-top)] max-md:pr-[env(safe-area-inset-right)] max-md:pb-[env(safe-area-inset-bottom)] max-md:pl-[env(safe-area-inset-left)]"
          >
            <SideBody {...props} />
          </ResizablePane>
        )}
      </div>
    </FileLinksContext.Provider>
  )
}

export function FilesToggle({ pane, variant = 'outline' }: { pane: FilesPane; variant?: 'outline' | 'ghost' }) {
  const open = pane.request !== null
  return (
    <ToggleButton
      pressed={open}
      onPressedChange={pane.setOpen}
      icon={FolderOpen}
      label="Files"
      iconOnly
      wideLabel
      variant={variant}
      hint={open ? 'Close Files' : 'Files: what the agent wrote, PDFs to read and notes to edit together'}
    />
  )
}
