import type { ConversationHit } from '@seti/shared'
import { ChevronRight, MessageSquareText, XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { SEARCH_CARD } from '@/components/ea/search-status'
import { seedFind } from '@/components/find/find-seed'
import { Button } from '@/components/ui/button'
import { CALM_KBD } from '@/components/ui/calm-overlay'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
  CommandShortcut,
  CommandItem,
} from '@/components/ui/command'
import { useTasks } from '@/hooks/useTasks'
import { inChordsFirst } from '@/lib/panels'
import { navigate, openSettingsCard, type Route } from '@/lib/route'
import { cn } from '@/lib/utils'
import { ConversationNote, ConversationResults } from './ConversationResults'
import { PaletteRow } from './PaletteRow'
import { completedQuery, conversationValues } from './conversation-values'
import {
  closePalette,
  COMMAND_PREFIX,
  CONVERSATION_PREFIX,
  isPaletteShortcut,
  takeReturnFocus,
  togglePalette,
  usePalette,
} from './palette-store'
import { reportPalettePick, targetOf } from './palette-usage'
import { PLACE_GROUPS, type Place } from './places'
import { browse, search, type EntryGroup, type PaletteEntry } from './rank'
import { loadRecent, rememberRecent } from './recent'
import { availableCommands, type CommandContext, type PaletteCommand } from './registry'
import { useRegisteredCommands } from './useCommands'
import { useConversationSearch } from './useConversationSearch'
import { usePlaces } from './usePlaces'

const RESULT_LIMIT = 60
const BROWSE_CAP = 8
const BROWSE_GROUPS = [PLACE_GROUPS.section, PLACE_GROUPS.agent]
const COMMANDS_HINT = 'hint:commands'
const CONVERSATIONS_HINT = 'hint:conversations'
const HINTS = [COMMANDS_HINT, CONVERSATIONS_HINT]

const placeEntry = (place: Place): PaletteEntry => ({
  id: place.id,
  group: PLACE_GROUPS[place.kind],
  title: place.title,
  detail: place.detail,
  detailTitle: place.detailTitle,
  keywords: place.keywords,
  icon: place.icon,
  status: place.status,
  color: place.color,
  shortcut: place.shortcut,
  run: () => {
    const { target } = place
    if ('run' in target) {
      target.run()
    } else {
      navigate(target.section, target.id)
    }
  },
})

const commandEntry = (command: PaletteCommand, context: CommandContext): PaletteEntry => ({
  id: `cmd:${command.id}`,
  group: command.group,
  title: command.titleFor?.(context) ?? command.title,
  detail: command.detail,
  keywords: command.titleFor === undefined ? command.keywords : `${command.title} ${command.keywords ?? ''}`,
  icon: command.icon,
  shortcut: command.shortcut,
  run: () => {
    command.run(context)
  },
})

function useCommandContext(route: Route): CommandContext {
  const { tasks } = useTasks()
  const agent = route.section === 'agents' ? (tasks.find((task) => task.id === route.id) ?? null) : null
  return useMemo(() => ({ route, agent }), [route, agent])
}

interface BodyProps {
  route: Route
  initialQuery: string
  onPick: (run: () => void) => void
}

function results(query: string, entries: readonly PaletteEntry[], recent: readonly string[], commandMode: boolean) {
  const term = commandMode ? query.slice(COMMAND_PREFIX.length) : query
  if (term.trim() !== '') {
    return search(term, entries, recent, RESULT_LIMIT)
  }
  return commandMode
    ? browse(entries, recent, { cap: Infinity })
    : browse(entries, recent, { cap: BROWSE_CAP, groups: BROWSE_GROUPS })
}

/** Opens the agent of a conversation hit, with find on its message unless the agent is archived. */
function openHit(query: string, hit: ConversationHit): void {
  if (!hit.archived) {
    seedFind(`/tasks/${hit.task_id}/search`, completedQuery(query, hit), hit.message_id)
  }
  navigate('agents', hit.task_id)
}

function HintRow({
  value,
  label,
  prefix,
  onPick,
}: {
  value: string
  label: string
  prefix: string
  onPick: () => void
}) {
  const Icon = value === COMMANDS_HINT ? ChevronRight : MessageSquareText
  return (
    <CommandItem value={value} onSelect={onPick}>
      <Icon className="text-muted-foreground" />
      <span className="flex-1">{label}</span>
      <CommandShortcut>type {prefix}</CommandShortcut>
    </CommandItem>
  )
}

function PaletteFooter({ placesMode }: { placesMode: boolean }) {
  return (
    <div className="flex shrink-0 items-center border-t border-border text-muted-foreground max-md:hidden gap-2.5 px-3.5 py-2 text-meta">
      <span>
        <kbd className={KEY}>Enter</kbd> open
      </span>
      <span>
        <kbd className={KEY}>Up/Down</kbd> move
      </span>
      <span>
        <kbd className={KEY}>Esc</kbd> close
      </span>
      {placesMode ? (
        <span className="ml-auto flex gap-2.5">
          <span>
            <kbd className={KEY}>{COMMAND_PREFIX}</kbd> commands
          </span>
          <span>
            <kbd className={KEY}>{CONVERSATION_PREFIX}</kbd> conversations
          </span>
        </span>
      ) : (
        <span className="ml-auto">
          <kbd className={KEY}>Backspace</kbd> places
        </span>
      )}
    </div>
  )
}

type PaletteMode = 'places' | 'commands' | 'conversations'

const PLACEHOLDERS: Record<PaletteMode, string> = {
  places: 'Search agents, PRs, pages...',
  commands: 'Run a command',
  conversations: "Search every agent's conversation",
}

function modeOf(query: string): PaletteMode {
  if (query.startsWith(COMMAND_PREFIX)) {
    return 'commands'
  }
  return query.startsWith(CONVERSATION_PREFIX) ? 'conversations' : 'places'
}

/** The palette's contents, mounted only while it is open so its lists poll only then. */
function PaletteBody({ route, initialQuery, onPick }: BodyProps) {
  const [query, setQuery] = useState(initialQuery)
  const [selected, setSelected] = useState('')
  const [recent, setRecent] = useState(loadRecent)
  const input = useRef<HTMLInputElement>(null)
  const places = usePlaces()
  const commands = useRegisteredCommands()
  const context = useCommandContext(route)
  const mode = modeOf(query)
  const commandMode = mode === 'commands'
  const conversationMode = mode === 'conversations'
  const conversations = useConversationSearch(conversationMode ? query.slice(CONVERSATION_PREFIX.length) : '')

  const groups: EntryGroup[] = useMemo(() => {
    if (conversationMode) {
      return []
    }
    const entries = commandMode
      ? availableCommands(commands, context).map((command) => commandEntry(command, context))
      : places.map(placeEntry)
    return results(query, entries, recent, commandMode)
  }, [query, commandMode, conversationMode, commands, context, places, recent])

  const ids = conversationMode
    ? conversationValues(conversations)
    : groups.flatMap((group) => group.items.map((item) => item.entry.id))
  const showHint = mode === 'places' && query.trim() === ''
  const first = ids[0] ?? (showHint ? COMMANDS_HINT : '')
  const value = (showHint && HINTS.includes(selected)) || ids.includes(selected) ? selected : first

  const term = mode === 'places' ? query : query.slice(1)
  const pick = (entry: PaletteEntry) => {
    reportPalettePick(commandMode ? 'commands' : 'places', targetOf(entry), term, ids.length)
    setRecent(rememberRecent(entry.id))
    onPick(entry.run)
  }
  const switchTo = (prefix: string) => () => {
    setQuery(prefix)
    setSelected('')
    input.current?.focus()
  }

  return (
    <Command shouldFilter={false} loop value={value} onValueChange={setSelected} className="min-h-0 flex-1">
      <CommandInput
        ref={input}
        value={query}
        onValueChange={(next) => {
          setQuery(next)
          setSelected('')
        }}
        placeholder={PLACEHOLDERS[mode]}
        className="max-md:pr-8"
      />
      <CommandList className="max-h-[min(28rem,60vh)] max-md:max-h-none max-md:flex-1">
        {conversationMode ? (
          <>
            <ConversationNote search={conversations} />
            <ConversationResults
              search={conversations}
              onOpen={(hit) => {
                reportPalettePick('conversations', 'conversation', term, ids.length)
                onPick(() => {
                  openHit(conversations.query, hit)
                })
              }}
              onSetup={() => {
                reportPalettePick('conversations', 'search_setup', term, ids.length)
                onPick(() => {
                  openSettingsCard('ea', SEARCH_CARD)
                })
              }}
            />
          </>
        ) : (
          <CommandEmpty>{commandMode ? 'No matching command.' : 'Nothing matches.'}</CommandEmpty>
        )}
        {groups.map((group) => (
          <CommandGroup key={group.heading} heading={group.heading}>
            {group.items.map((item) => (
              <PaletteRow
                key={item.entry.id}
                item={item}
                onPick={() => {
                  pick(item.entry)
                }}
              />
            ))}
          </CommandGroup>
        ))}
        {showHint && (
          <CommandGroup heading="More">
            <HintRow
              value={COMMANDS_HINT}
              label="Show commands"
              prefix={COMMAND_PREFIX}
              onPick={switchTo(COMMAND_PREFIX)}
            />
            <HintRow
              value={CONVERSATIONS_HINT}
              label="Search conversations"
              prefix={CONVERSATION_PREFIX}
              onPick={switchTo(CONVERSATION_PREFIX)}
            />
          </CommandGroup>
        )}
      </CommandList>
      <PaletteFooter placesMode={mode === 'places'} />
    </Command>
  )
}

/** Ctrl+K anywhere, even in a field, opens or closes the palette. */
function usePaletteShortcut(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isPaletteShortcut(e)) {
        e.preventDefault()
        if (inChordsFirst(e.target)) {
          e.stopPropagation()
        }
        if (!e.repeat) {
          togglePalette()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [])
}

/** A key named in the footer, as a small outlined cap. */
const KEY = cn(CALM_KBD, 'mr-0.5')

const DESKTOP = 'top-[12vh] flex max-h-[min(36rem,76vh)] flex-col sm:max-w-155'
const PHONE = 'max-sm:max-w-none max-md:translate-x-0 max-md:overflow-hidden'

/** On a phone the palette floats as a rounded card under the sky strip instead of filling it. */
const CALM_PHONE = cn(
  'max-md:inset-x-2.5 max-md:top-[calc(env(safe-area-inset-top)+2.5rem)] max-md:bottom-auto',
  'max-md:h-auto max-md:max-h-[calc(var(--app-height,100dvh)-env(safe-area-inset-top)-3.5rem)]',
  'max-md:w-auto max-md:pt-0 max-md:pb-0 max-md:border',
)

/** Ctrl+K goes to places, runs commands after `>` as in VS Code, or searches chats after `?`. */
export function CommandPalette({ route }: { route: Route }) {
  const { open, initialQuery } = usePalette()
  const pending = useRef<(() => void) | null>(null)
  usePaletteShortcut()

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          closePalette()
        }
      }}
      title="Search Seti"
      description="Go to an agent, pull request or page. Type > for commands, ? to search conversations."
      className={cn(DESKTOP, PHONE, CALM_PHONE)}
      contentProps={{
        onCloseAutoFocus: (e) => {
          // A pick runs after the dialog unmounts, so focus it moves is not taken back.
          e.preventDefault()
          const run = pending.current
          pending.current = null
          const back = takeReturnFocus()
          if (run === null) {
            back?.focus()
          } else {
            run()
          }
        },
      }}
    >
      <ErrorBoundary name="Search" kind="inline" resetKey={open}>
        <PaletteBody
          route={route}
          initialQuery={initialQuery}
          onPick={(run) => {
            pending.current = run
            closePalette()
          }}
        />
      </ErrorBoundary>
      <DialogPrimitive.Close asChild>
        <Button variant="ghost" size="icon-sm" className="absolute md:hidden top-0.5 right-0.5 size-11">
          <XIcon />
          <span className="sr-only">Close</span>
        </Button>
      </DialogPrimitive.Close>
    </CommandDialog>
  )
}
