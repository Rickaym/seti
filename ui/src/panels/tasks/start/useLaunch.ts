import type { Task } from '@seti/shared'
import { useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { sendAsUser, showFirstMessage } from '@/hooks/usePendingSends'
import { refreshTasks, useTasks } from '@/hooks/useTasks'
import { drafts, taskDraftKey } from '@/lib/drafts'
import { DOCK_MS, fadeAway, fadeIn, slideFrom, type Box } from '@/lib/motion'
import { navigate } from '@/lib/route'
import { beginHandoff, endHandoff } from './handoff'
import { arrive, holdFocus, openTranscript, warmTranscript } from './handover'
import { handOverDue, IDLE, launchStep, launched, PAINT_WAIT_MS } from './launch'
import type { FirstMessage, StartAgent, StartFlow } from './useStartAgent'

/** The name types in over about this long once it arrives, before the page hands over. */
const NAMING_MS = 600

/** The page's parts the transition moves, fades or measures. */
export interface LaunchParts {
  root: RefObject<HTMLDivElement | null>
  box: RefObject<HTMLDivElement | null>
  bubble: RefObject<HTMLDivElement | null>
  line: RefObject<HTMLDivElement | null>
  /** The greeting, the chips and the page tools, which leave as the message is sent. */
  leaving: () => readonly (HTMLElement | null)[]
}

interface Before {
  box: Box | null
  field: Box | null
}

const rectOf = (element: Element | null | undefined): Box | null => element?.getBoundingClientRect() ?? null

/** Messages typed while the agent is set up go out as replies once it exists; commands wait. */
const queueable = (text: string) => text.trim() !== '' && !/^\s*[/!]/.test(text)

/** Moves the box from where it was and brings in what the new state shows. */
function settle(parts: LaunchParts, was: Before, isLaunched: boolean): void {
  const box = parts.box.current
  if (box !== null && was.box !== null) {
    slideFrom(box, was.box)
  }
  if (!isLaunched) {
    for (const part of parts.leaving()) {
      if (part !== null) {
        fadeIn(part, DOCK_MS / 2)
      }
    }
    return
  }
  const bubble = parts.bubble.current
  if (bubble !== null) {
    if (was.field !== null) {
      slideFrom(bubble, was.field)
    }
    fadeIn(bubble)
  }
  if (parts.line.current !== null) {
    fadeIn(parts.line.current, DOCK_MS / 2)
  }
}

/**
 * Swaps in the agent's view in one commit, started off where the page leaves it: unsent text in
 * its box and the focus kept, so no frame paints between them.
 */
function handOver(parts: LaunchParts, taskId: string, typed: string, clear: () => void): void {
  if (typed.trim() !== '') {
    drafts.write(taskDraftKey(taskId), typed)
  }
  openTranscript(taskId)
  const focus = holdFocus(parts.box.current?.querySelector('textarea') ?? null)
  flushSync(() => {
    clear()
    endHandoff(taskId)
  })
  arrive(focus)
}

/**
 * The start page turning into the new agent's chat: the box docks, the message moves into the
 * conversation, the name is written, then the agent's own view replaces the page where it stands.
 */
export function useLaunch(start: StartAgent, parts: LaunchParts, routeId: string | null) {
  const [launch, dispatch] = useReducer(launchStep, IDLE)
  const [queued, setQueued] = useState<string[]>([])
  const [named, setNamed] = useState(false)
  const [warm, setWarm] = useState(false)
  const [waited, setWaited] = useState(false)
  const { tasks } = useTasks()
  const before = useRef<Before | null>(null)
  const alive = useRef(true)
  const arrived = useRef(false)
  /** What the box holds now, for a failed start that puts its message back before it. */
  const typedNow = useRef(start.prompt)
  const taskId = launch.phase === 'created' ? launch.taskId : null
  const listed = taskId !== null && tasks.some((task) => task.id === taskId)
  const isLaunched = launched(launch)

  const flow: StartFlow = {
    onSending: (text) => {
      const box = parts.box.current
      before.current = { box: rectOf(box), field: rectOf(box?.querySelector('textarea')) }
      if (parts.root.current !== null) {
        fadeAway(parts.leaving(), parts.root.current)
      }
      start.setPrompt('')
      dispatch({ type: 'send', text })
    },
    onCreated: (task: Task, first: FirstMessage) => {
      if (!alive.current) {
        return
      }
      showFirstMessage(task.id, first.clientId, first.text)
      dispatch({ type: 'created', taskId: task.id, title: task.title, color: task.color })
      beginHandoff(task.id)
      navigate('agents', task.id)
    },
    onFailed: (text) => {
      if (!alive.current) {
        return
      }
      before.current = { box: rectOf(parts.box.current), field: null }
      setQueued([])
      dispatch({ type: 'failed' })
      const typed = typedNow.current
      start.setPrompt(typed.trim() === '' ? text : `${text}\n${typed}`)
    },
  }

  useLayoutEffect(() => {
    typedNow.current = start.prompt
  })

  useLayoutEffect(() => {
    const was = before.current
    before.current = null
    if (was !== null) {
      settle(parts, was, isLaunched)
    }
  }, [isLaunched, parts])

  const sendQueued = useEffectEvent((id: string) => {
    for (const text of queued) {
      void sendAsUser(id, text)
    }
  })
  useEffect(() => {
    if (taskId === null) {
      return undefined
    }
    const id = taskId
    sendQueued(id)
    const naming = setTimeout(
      () => {
        setNamed(true)
      },
      Math.max(NAMING_MS, DOCK_MS),
    )
    const wait = setTimeout(() => {
      setWaited(true)
    }, PAINT_WAIT_MS)
    return () => {
      clearTimeout(naming)
      clearTimeout(wait)
      endHandoff(id)
    }
  }, [taskId])

  useEffect(() => {
    if (taskId === null || !listed) {
      return undefined
    }
    let live = true
    void warmTranscript(taskId, Date.now() + PAINT_WAIT_MS, () => live).then((done) => {
      if (live) {
        refreshTasks()
        setWarm(done)
      }
    })
    return () => {
      live = false
    }
  }, [taskId, listed])

  const finish = useEffectEvent((id: string) => {
    handOver(parts, id, start.prompt, () => {
      start.setPrompt('')
    })
  })
  const due = taskId !== null && handOverDue(listed && warm, named, waited ? PAINT_WAIT_MS : 0)
  useEffect(() => {
    if (!due) {
      return undefined
    }
    const timer = setTimeout(() => {
      finish(taskId)
    })
    return () => {
      clearTimeout(timer)
    }
  }, [due, taskId])

  const reset = useEffectEvent((id: string) => {
    endHandoff(id)
    arrived.current = false
    start.setPrompt('')
    start.setStarting(false)
    setQueued([])
    setNamed(false)
    setWarm(false)
    setWaited(false)
    dispatch({ type: 'reset' })
  })
  useEffect(() => {
    if (taskId === null) {
      return
    }
    if (routeId === taskId) {
      arrived.current = true
    } else if (arrived.current) {
      reset(taskId)
    }
  }, [routeId, taskId])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  /** A message sent from the box while the agent is set up. */
  const sendNext = () => {
    const text = start.prompt
    if (!queueable(text)) {
      return
    }
    start.setPrompt('')
    setQueued((list) => [...list, text])
    if (taskId !== null) {
      void sendAsUser(taskId, text)
    }
  }

  return { launch, queued, flow, sendNext }
}
