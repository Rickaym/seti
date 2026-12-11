import { isDirect } from '@seti/shared'
import { RefreshCw, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorText } from '@/api'
import { ChatFindBar } from '@/components/ChatFindBar'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Hint } from '@/components/Hint'
import { ResizablePane } from '@/components/resize/ResizablePane'
import { FIND_SHORTCUT } from '@/components/shortcuts/find'
import { useFocusLanding } from '@/components/shortcuts/landing'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useChatFindIn } from '@/hooks/useChatFind'
import { useNarrow } from '@/hooks/useMedia'
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss'
import { PANES } from '@/lib/pane-size'
import { PANEL } from '@/lib/panels'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { FileLinksContext, type FileLinks } from '@/panels/files/file-links'
import { openInTask } from '@/panels/files/open-in-task'
import { createPathResolver } from '@/panels/files/path-resolver'
import { DirectToggle } from './DirectMark'
import { TeamComposer } from './TeamComposer'
import { TeamMessageList } from './TeamMessageList'
import { TEAM_SHORTCUT, useTeamChat, useTeamChatStore } from './team-context'
import { shownMessages } from './team-store'

/** Workspace paths link to their agent's Files view; on phones the chat closes first. */
function useWorkspaceLinks(): FileLinks {
  const store = useTeamChatStore()
  const narrow = useNarrow()
  const resolver = useMemo(() => createPathResolver(null), [])
  return useMemo<FileLinks>(
    () => ({
      taskId: null,
      resolver,
      open: (target) => {
        if (target.task_id === undefined) {
          return
        }
        if (narrow) {
          store.setOpen(false)
        }
        openInTask(target.task_id, target)
      },
    }),
    [resolver, store, narrow],
  )
}

function TeamChatContent({ titled }: { titled: boolean }) {
  const store = useTeamChatStore()
  const state = useTeamChat()
  const links = useWorkspaceLinks()
  const body = useRef<HTMLDivElement>(null)
  useFocusLanding(body, 'team')
  const jumpTo = useCallback(async (id: number) => store.jumpTo(id), [store])
  const backToLatest = useCallback(() => {
    store.backToLatest()
  }, [store])
  const { find, closeFind, marks } = useChatFindIn({
    path: '/team/search',
    target: 'team',
    root: body,
    jumpTo,
    backToLatest,
    command: { id: 'team.find', title: 'Search the group chat', group: 'General' },
  })
  const shown = shownMessages(state)
  const [direct, setDirect] = useState(true)
  const messages = direct ? shown.messages : shown.messages.filter((message) => !isDirect(message))

  useEffect(() => {
    store.markSeen()
  }, [store, state.messages])

  const Title = titled ? SheetTitle : 'h2'
  return (
    <div ref={body} {...PANEL} className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        <Title className="text-sm font-semibold">Group chat</Title>
        {state.connected ? (
          <span className="size-1.5 rounded-full bg-success" aria-label="Live" role="img" />
        ) : (
          <Hint text="Disconnected. Reconnect to get the latest messages">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Reconnect"
              data-testid="team-chat-reconnect"
              onClick={() => {
                store.reconnect()
              }}
            >
              <RefreshCw className="text-muted-foreground" />
            </Button>
          </Hint>
        )}
        {titled && <SheetDescription className="sr-only">Messages between you, the EA and the agents</SheetDescription>}
        <DirectToggle shown={direct} onChange={setDirect} />
        <Hint text={`Find in the group chat (${FIND_SHORTCUT})`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Find in the group chat"
            data-testid="team-find-open"
            onClick={find.openFind}
          >
            <Search />
          </Button>
        </Hint>
        <Hint text={`Close (${TEAM_SHORTCUT})`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close group chat"
            onClick={() => {
              store.setOpen(false)
            }}
          >
            <X />
          </Button>
        </Hint>
      </div>
      <ChatFindBar find={find} onClose={closeFind} className="px-2" />
      <FileLinksContext.Provider value={links}>
        <TeamMessageList
          messages={messages}
          members={state.members}
          hasOlder={shown.hasOlder}
          loadingOlder={state.loadingOlder}
          onLoadOlder={() => {
            void store.loadOlder().catch((e: unknown) => toast.error(errorText(e)))
          }}
          detached={
            state.window === null
              ? null
              : {
                  hasNewer: state.window.has_newer,
                  loadingNewer: state.loadingNewer,
                  onLoadNewer: () => {
                    void store.loadNewer().catch((e: unknown) => toast.error(errorText(e)))
                  },
                  onLatest: backToLatest,
                }
          }
          latestRequest={state.latestRequest}
          find={marks}
        />
      </FileLinksContext.Provider>
      <TeamComposer members={state.members} />
    </div>
  )
}

function TeamChatBody({ titled }: { titled: boolean }) {
  return (
    <ErrorBoundary name="Group chat">
      <TeamChatContent titled={titled} />
    </ErrorBoundary>
  )
}

/** Group chat beside the page, or over it with `overlay`; on phones a sheet navigating closes. */
export function TeamChatPanel({ overlay = false }: { overlay?: boolean }) {
  const narrow = useNarrow()
  const [calm] = useCalmLayout()
  const store = useTeamChatStore()
  const { open } = useTeamChat()
  const pane = useRef<HTMLDivElement>(null)
  useOutsideDismiss(overlay && open && !narrow, {
    inside: () => pane.current?.parentElement ?? null,
    state: open,
    onDismiss: () => {
      store.setOpen(false)
    },
  })
  useEffect(() => {
    if (!narrow || !open) {
      return
    }
    const close = () => {
      store.setOpen(false)
    }
    window.addEventListener('hashchange', close)
    return () => {
      window.removeEventListener('hashchange', close)
    }
  }, [narrow, open, store])
  if (narrow) {
    return (
      <Sheet
        open={open}
        onOpenChange={(next) => {
          store.setOpen(next)
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
          }}
          className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none"
          data-testid="team-chat-panel"
          data-typing-room=""
        >
          <TeamChatBody titled />
        </SheetContent>
      </Sheet>
    )
  }
  if (!open) {
    return null
  }
  return (
    <ResizablePane
      spec={PANES.team}
      side="end"
      label="Resize group chat"
      className={cn(
        'flex flex-col',
        calm ? 'bg-sidebar' : 'bg-card',
        overlay && 'absolute inset-y-0 right-0 z-30 shadow-xl',
      )}
    >
      <aside
        ref={pane}
        aria-label="Group chat"
        data-testid="team-chat-panel"
        className="flex min-h-0 flex-1 flex-col border-l border-border"
      >
        <TeamChatBody titled={false} />
      </aside>
    </ResizablePane>
  )
}
