import { EA_CONFIRM_QUESTION } from '@seti/shared'
import { Check, MessageSquarePlus, Phone, X } from 'lucide-react'
import { useEffect, useMemo, useRef, type ReactElement, type RefObject } from 'react'
import { apiPost } from '@/api'
import { CalmPageBar } from '@/components/CalmPageBar'
import { Hint } from '@/components/Hint'
import { SetupCard } from '@/components/ea/SetupCard'
import { useEaCall, useEaCallStore, useEaHistoryStore } from '@/components/ea/call-context'
import { callActive } from '@/components/ea/call-state'
import { CALL_SHORTCUT } from '@/components/ea/call-status'
import { chatNeed, setupNeed, useEaHealth, type HealthState } from '@/components/ea/useEaHealth'
import { refreshEaUnread, useEaUnread } from '@/components/ea/useEaInbox'
import {
  markRepliesSeen,
  takeEaFocus,
  useEaChatShown,
  useEaReplies,
  useShowEaChat,
  wantedEaFocus,
} from '@/components/ea/useEaReplies'
import { useNewConversation } from '@/components/ea/useNewConversation'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { useDraft } from '@/hooks/useDraft'
import { useEscapeKeys } from '@/hooks/useEscapeKeys'
import { useCoarsePointer } from '@/hooks/useMedia'
import { EA_CHAT_DRAFT } from '@/lib/drafts'
import { PANEL } from '@/lib/panels'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { CallCard } from '@/panels/ea/CallCard'
import { EaComposer } from '@/panels/ea/EaComposer'
import { EaSettings } from '@/panels/ea/EaSettings'
import { InboxMenu } from '@/panels/ea/InboxMenu'
import { ThinkingLine } from '@/panels/ea/ThinkingLine'
import { chatView, EA_TASK_ID, lastReply, liveRows } from '@/panels/ea/rows'
import { useEaChat, type EaChat } from '@/panels/ea/useEaChat'
import { TranscriptPane } from '@/panels/tasks/TranscriptPane'
import { CALM_COLUMN } from '@/panels/tasks/calm-classes'

const COLUMN = 'mx-auto w-full max-w-3xl'
const NO_REWINDS: [] = []
const NO_SUBTASKS: [] = []

function Empty() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="max-w-sm space-y-2 text-center text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Nothing said yet</p>
        <p>Ask what is running, which PRs need you, or what to start next. Type or call; both carry on here.</p>
      </div>
    </div>
  )
}

/** Quick answers to the EA asking before it acts; typing yes works just as well. */
function Confirm({ onAnswer }: { onAnswer: (text: string) => void }) {
  return (
    <div className="shrink-0 px-5 pt-2 max-md:px-3 calm:px-8 calm:max-md:px-2.5">
      <div
        className="mx-auto flex w-full max-w-3xl items-center gap-2 calm:max-w-180 calm:[&_[data-slot=button]]:rounded-lg"
        role="group"
        aria-label="Answer"
      >
        <Button
          size="sm"
          onClick={() => {
            onAnswer('Yes, go ahead.')
          }}
        >
          <Check />
          Yes
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onAnswer('No, leave it.')
          }}
        >
          <X />
          No
        </Button>
      </div>
    </div>
  )
}

/** While the chat is on screen, loads new EA messages and marks them seen on every device. */
function useRepliesSeen(latest: number | undefined) {
  useShowEaChat()
  const shown = useEaChatShown()
  const { data } = useEaReplies()
  const store = useEaHistoryStore()
  const newer = (data?.replies ?? []).some((reply) => latest === undefined || reply.id > latest)
  useEffect(() => {
    if (shown && newer) {
      void (latest === undefined ? store.revalidate() : store.refresh())
    }
  }, [shown, newer, store, data, latest])
  const covered = (data?.replies ?? []).some((reply) => latest !== undefined && reply.id <= latest)
  const through = covered ? latest : undefined
  useEffect(() => {
    if (shown && through !== undefined) {
      markRepliesSeen({ through }).catch(() => undefined)
    }
  }, [shown, through])
}

/** Brings the message a notification opened into view, loading earlier pages until it is shown. */
function useFocusedMessage(root: RefObject<HTMLDivElement | null>, rows: readonly { id: number }[], chat: EaChat) {
  const { entries, hasOlder, loadingOlder, loadOlder } = chat
  useEffect(() => {
    const id = takeEaFocus((wanted) => rows.some((row) => row.id === wanted))
    if (id !== null) {
      root.current?.querySelector(`[data-message-id="${String(id)}"]`)?.scrollIntoView({ block: 'center' })
      return
    }
    const wanted = wantedEaFocus()
    const oldest = entries[0]?.id
    if (wanted !== null && oldest !== undefined && wanted < oldest && hasOlder && !loadingOlder) {
      void loadOlder()
    }
  }, [root, rows, entries, hasOlder, loadingOlder, loadOlder])
}

/** Picks up what reaches the inbox while the chat is open, and marks it seen. */
function useInboxSeen() {
  const store = useEaHistoryStore()
  const { data } = useEaUnread()
  const unread = data?.unread ?? 0
  const waiting = data?.waiting ?? 0
  const opened = useRef(false)
  useEffect(() => {
    let live = true
    const first = !opened.current
    opened.current = true
    const settle = async () => {
      await (first ? store.revalidate() : store.refresh())
      if (live && unread > 0) {
        await apiPost('/ea/inbox/read', {})
        refreshEaUnread()
      }
    }
    settle().catch(() => undefined)
    return () => {
      live = false
    }
  }, [store, unread, waiting])
}

/** Touch screens skip the hint, which a tap would only flash. */
function Hinted({ text, touch, children }: { text: string; touch: boolean; children: ReactElement }) {
  return touch ? children : <Hint text={text}>{children}</Hint>
}

/** Calm header buttons: rounded, a step larger, and a thumb's height on a touch screen. */
const CALM_ACTION = 'calm:h-8 calm:rounded-lg calm:px-2.5 calm:text-sm calm:pointer-coarse:h-11'

/** Starts a call from the page; while the EA lacks what calls need, it leads to the settings. */
function CallButton({ health, touch, calm }: { health: HealthState; touch: boolean; calm: boolean }) {
  const store = useEaCallStore()
  const need = setupNeed(health)
  const hint = need === null ? `Talk to the EA (${CALL_SHORTCUT.label})` : 'Calls need setup; opens Settings, EA'
  return (
    <Hinted text={hint} touch={touch}>
      <Button
        size={touch ? 'sm' : 'xs'}
        variant={calm ? 'default' : 'ghost'}
        className={cn(CALM_ACTION, 'calm:ml-1')}
        aria-keyshortcuts={need === null ? CALL_SHORTCUT.aria : undefined}
        onClick={() => {
          if (need === null) {
            void store.connect()
          } else {
            navigate('settings', 'ea')
          }
        }}
      >
        <Phone className="size-4" />
        Call
      </Button>
    </Hinted>
  )
}

interface ActionsProps {
  health: HealthState
  touch: boolean
  calm: boolean
  calling: boolean
  /** New conversation waits while the EA replies, and has nothing to forget in an empty chat. */
  canStartNew: boolean
  onStartNew: () => void
}

/** Watch, New and Settings, then Call: under the message box, or in the Calm page header. */
function EaActions({ health, touch, calm, calling, canStartNew, onStartNew }: ActionsProps) {
  return (
    <div className="flex shrink-0 items-center calm:gap-0.5">
      {!calling && !calm && <CallButton health={health} touch={touch} calm={false} />}
      <InboxMenu className={CALM_ACTION} />
      <Hinted text="New conversation; the EA forgets this one" touch={touch}>
        <Button
          size={touch ? 'sm' : 'xs'}
          variant="ghost"
          className={cn('text-muted-foreground', CALM_ACTION)}
          aria-label="New conversation"
          disabled={!canStartNew}
          onClick={onStartNew}
        >
          <MessageSquarePlus className="size-4" />
          New
        </Button>
      </Hinted>
      <EaSettings touch={touch} labelled={calm} />
      {!calling && calm && <CallButton health={health} touch={touch} calm />}
    </div>
  )
}

/** The EA as a typed chat and a call, over one conversation. */
export function EaPanel() {
  const chat = useEaChat()
  const { state, refresh } = useEaHealth()
  const need = chatNeed(state)
  const call = useEaCall()
  const calling = callActive(call.phase)
  const touch = useCoarsePointer()
  const [calm] = useCalmLayout()
  const startNew = useNewConversation()
  const [draft, setDraft] = useDraft(EA_CHAT_DRAFT)
  const root = useRef<HTMLDivElement>(null)
  const { entries, live, replying, stop } = chat
  useEscapeKeys({ root, busy: replying, onStop: stop })
  useInboxSeen()
  useRepliesSeen(entries.at(-1)?.id)

  const view = useMemo(() => chatView(entries), [entries])
  const inFlight = useMemo(() => liveRows(entries, live), [entries, live])
  const rows = useMemo(() => (inFlight.length === 0 ? view.rows : [...view.rows, ...inFlight]), [view, inFlight])
  const stream = {
    messages: rows,
    hasOlder: chat.hasOlder,
    loadingOlder: chat.loadingOlder,
    loadOlder: chat.loadOlder,
  }
  useFocusedMessage(root, rows, chat)
  const asking = !replying && (lastReply(entries)?.trimEnd().endsWith(EA_CONFIRM_QUESTION) ?? false)
  const disabled = need === null ? null : 'The EA cannot answer until it is set up.'

  const send = async (text: string) => {
    setDraft('')
    if (!(await chat.send(text))) {
      setDraft(text)
    }
  }

  const actions = (
    <EaActions
      health={state}
      touch={touch}
      calm={calm}
      calling={calling}
      canStartNew={!replying && entries.length > 0}
      onStartNew={() => void startNew()}
    />
  )

  return (
    <div ref={root} {...PANEL} className="flex h-full min-h-0 flex-col">
      {calm ? <CalmPageBar title="EA" actions={actions} /> : <h1 className="sr-only">EA</h1>}
      {need !== null && (
        <div className="shrink-0 text-xs">
          <SetupCard need={need} onCheck={refresh} blocked="answer" />
        </div>
      )}
      {rows.length === 0 && chat.loaded ? (
        <Empty />
      ) : (
        <TranscriptPane
          taskId={EA_TASK_ID}
          stream={stream}
          load={{ pending: !chat.loaded, failed: chat.failed, onRetry: chat.retry }}
          rewinds={NO_REWINDS}
          running={replying}
          subtasks={NO_SUBTASKS}
          marks={view.marks}
          contentClassName={cn(COLUMN, CALM_COLUMN)}
        />
      )}
      <ThinkingLine live={replying ? live : null} />
      {calling && (
        <div className="shrink-0 px-3 pt-2 max-md:px-2 calm:px-8 calm:max-md:px-2.5">
          <div className={cn(COLUMN, 'calm:max-w-180')}>
            <CallCard call={call} touch={touch} />
          </div>
        </div>
      )}
      {asking && <Confirm onAnswer={(text) => void chat.send(text)} />}
      <EaComposer
        draft={draft}
        onDraftChange={setDraft}
        replying={replying}
        retrying={chat.retrying}
        disabled={disabled}
        onSend={(text) => void send(text)}
        onStop={stop}
        actions={calm ? undefined : actions}
      />
    </div>
  )
}
