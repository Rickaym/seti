import type { ContextFile, ContextPack, ExampleRoleId } from '@seti/shared'
import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiGet, apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { DetailPane, ListPane } from '@/components/SplitPane'
import { Button } from '@/components/ui/button'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { useNarrow } from '@/hooks/useMedia'
import { useUnseenChanges } from '@/hooks/useUnseenChanges'
import { PANES } from '@/lib/pane-size'
import { navigate } from '@/lib/route'
import { toast } from '@/lib/toast'
import { ContextList } from '@/panels/context/ContextList'
import { FileEditor } from '@/panels/context/FileEditor'
import { PackEditor } from '@/panels/context/PackEditor'
import { DEFAULT_SELECTION, packSelection, parseSelection, revisionRef } from '@/panels/context/selection'
import { KnowledgePage } from '@/panels/knowledge/KnowledgePage'
import { SidebarTakeover } from '@/shell/calm/SidebarTakeover'
import { useListsInSidebar } from '@/shell/calm/sidebar-state'

export function ContextPanel({ selectedId }: { selectedId: string | null }) {
  const [files, setFiles] = useState<ContextFile[]>([])
  const [packs, setPacks] = useState<ContextPack[]>([])
  const [dirty, setDirty] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const selected = selectedId ?? DEFAULT_SELECTION
  const selection = parseSelection(selected)
  const { isUnseen, markSeen } = useUnseenChanges(packs)
  const ref = useMemo(() => revisionRef(parseSelection(selected)), [selected])
  const selectedUnseen = ref !== null && isUnseen(ref.object_type, ref.object_id)

  useEffect(() => {
    if (selectedUnseen) {
      markSeen(ref)
    }
  }, [selectedUnseen, ref, markSeen])

  const toggleHistory = () => {
    setHistoryOpen((open) => !open)
  }

  const load = useCallback(() => {
    Promise.all([apiGet<ContextFile[]>('/context/files'), apiGet<ContextPack[]>('/context/packs')])
      .then(([nextFiles, nextPacks]) => {
        setFiles(nextFiles)
        setPacks(nextPacks)
      })
      .catch((e: unknown) => toast.error(errorText(e)))
  }, [])

  useEffect(load, [load])

  useLeaveGuard(dirty)

  const select = (next: string) => {
    if (next !== selectedId) {
      navigate('context', next)
    }
  }

  const takeover = useListsInSidebar()
  const narrow = useNarrow()
  const refresh = (
    <Hint text="Read the files and packs again">
      <Button size="icon-sm" variant="ghost" aria-label="Refresh" onClick={load}>
        <RefreshCw />
      </Button>
    </Hint>
  )
  const addExample = (id: ExampleRoleId) => {
    apiPost<ContextPack>(`/context/examples/${id}`)
      .then((pack) => {
        load()
        navigate('context', packSelection(pack.id), { force: true })
      })
      .catch((e: unknown) => toast.error(errorText(e)))
  }

  const list = (
    <ContextList
      files={files}
      packs={packs}
      selected={narrow && selectedId === null ? '' : selected}
      onSelect={select}
      onAddExample={addExample}
      agentChanged={isUnseen}
    />
  )

  return (
    <div className="flex h-full min-h-0">
      {takeover ? (
        <SidebarTakeover title="Context" actions={refresh}>
          {list}
        </SidebarTakeover>
      ) : (
        <ListPane detailOpen={selectedId !== null} pane={PANES.context} label="Resize context list">
          <div
            data-slot="page-bar"
            className="flex items-center justify-between border-b border-border py-2 min-h-12 pr-2 pl-4 max-md:min-h-14 max-md:py-1 max-md:pr-3"
          >
            <h1 className="text-sm font-semibold max-md:font-heading max-md:text-subheading">Context</h1>
            {refresh}
          </div>
          {list}
        </ListPane>
      )}
      <DetailPane detailOpen={selectedId !== null}>
        {selection.kind === 'knowledge' && <KnowledgePage key={selection.view} view={selection.view} />}
        {selection.kind === 'file' && (
          <FileEditor
            key={selected}
            fileKey={selection.key}
            onSaved={load}
            onDirtyChange={setDirty}
            historyOpen={historyOpen}
            onToggleHistory={toggleHistory}
          />
        )}
        {selection.kind === 'pack' && (
          <PackEditor
            key={selected}
            packId={selection.id}
            newKind={selection.newKind}
            onDirtyChange={setDirty}
            historyOpen={historyOpen}
            onToggleHistory={toggleHistory}
            onSaved={(pack) => {
              load()
              navigate('context', packSelection(pack.id), { force: true })
            }}
            onDefaultChanged={load}
            onDeleted={() => {
              load()
              navigate('context', undefined, { force: true })
            }}
          />
        )}
      </DetailPane>
    </div>
  )
}
