import type { APIRequestContext, Page } from '@playwright/test'
import { HOLD_PROMPT } from './fake-claude.js'
import { expect } from './fixtures.js'

/** What one painted frame of the start transition showed. */
export interface Frame {
  hash: string
  /** Which message box node showed, by first appearance; -1 for none. */
  box: number
  boxTop: number | null
  /** The first message showed outside the box, in the conversation. */
  first: boolean
  /** Text in the page's main area, so an empty column reads 0. */
  text: number
  /** The focused element is a message box's field. */
  focused: boolean
  header: string
  /** The start page still covers the agent's view. */
  covering: boolean
}

/** What the frames showed, and the keyframes of each animation the page's own script ran. */
export interface Sampled {
  frames: Frame[]
  moves: string[]
}

/** Runs in the page: samples every frame until `__stopFrames` is called. */
function sample(prompt: string): void {
  const store = window as unknown as { __frames: unknown[]; __moves: string[]; __stopFrames: () => void }
  const nodes: Element[] = []
  const frames: unknown[] = []
  const moves: string[] = []
  const seen = new WeakSet<Animation>()
  let running = true
  const idOf = (node: Element | null) => {
    if (node === null) {
      return -1
    }
    if (!nodes.includes(node)) {
      nodes.push(node)
    }
    return nodes.indexOf(node)
  }
  const firstShown = (main: Element) =>
    [...main.querySelectorAll('[data-find-text], [data-own-bubble]')].some(
      (element) => element.textContent.trim() === prompt && element.getBoundingClientRect().height > 0,
    )
  const noteMoves = () => {
    const scripted = document
      .getAnimations()
      .filter((each) => !(each instanceof CSSAnimation) && !(each instanceof CSSTransition) && !seen.has(each))
    for (const animation of scripted) {
      seen.add(animation)
      moves.push(JSON.stringify((animation.effect as KeyframeEffect | null)?.getKeyframes() ?? []))
    }
  }
  const frameOf = (main: Element) => {
    const box = main.querySelector('[data-testid="message-box"]')
    const active = document.activeElement
    return {
      hash: window.location.hash,
      box: idOf(box),
      boxTop: box === null ? null : Math.round(box.getBoundingClientRect().top),
      first: firstShown(main),
      text: main.textContent.trim().length,
      focused: active instanceof HTMLTextAreaElement && active.closest('[data-testid="message-box"]') !== null,
      header: main.querySelector('[data-testid="agent-header"]')?.textContent ?? '',
      covering: main.querySelector('[data-start-page]') !== null,
    }
  }
  const tick = () => {
    const main = document.querySelector('main')
    noteMoves()
    if (main !== null) {
      frames.push(frameOf(main))
    }
    if (running) {
      requestAnimationFrame(tick)
    }
  }
  store.__frames = frames
  store.__moves = moves
  store.__stopFrames = () => {
    running = false
  }
  requestAnimationFrame(tick)
}

/** Starts sampling frames; the returned call stops and returns what they showed. */
export async function sampleFrames(page: Page, prompt: string): Promise<() => Promise<Sampled>> {
  await page.evaluate(sample, prompt)
  return async () =>
    page.evaluate(() => {
      const store = window as unknown as { __frames: Frame[]; __moves: string[]; __stopFrames: () => void }
      store.__stopFrames()
      return { frames: store.__frames, moves: store.__moves }
    })
}

/** Holds the start request a while, so the frames show Seti setting the agent up. */
export async function slowStart(page: Page, ms = 1200): Promise<void> {
  await page.route('**/api/tasks/start', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    await route.continue()
  })
}

/** Keeps every stored message of new agents from the page, as while a session is slow to start. */
export async function holdMessages(page: Page): Promise<() => Promise<void>> {
  const messages = /\/api\/tasks\/[\da-f-]{36}\/(messages|stream)\b/
  let open = () => undefined
  const opened = new Promise<undefined>((resolve) => {
    open = () => {
      resolve(undefined)
    }
  })
  await page.route(messages, async (route) => {
    await opened
    await route.continue().catch(() => undefined)
  })
  return async () => {
    open()
    await page.unroute(messages)
  }
}

/** A first message whose turn keeps running, so the agent stays in its first turn. */
export const heldPrompt = (words: string) => `${words}, ${HOLD_PROMPT}`

export const agentIdOf = (page: Page) => new URL(page.url()).hash.split('/')[1] ?? ''

/** Stops and deletes the agent the page opened. */
export async function removeAgent(page: Page, request: APIRequestContext): Promise<void> {
  const id = agentIdOf(page)
  await request.post(`/api/tasks/${id}/stop`)
  await page.goto('/#agents')
  expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
}

/**
 * The checks every first prompt makes, phone or desktop: one box node through the move and the
 * agent's name, never a frame without the box or the message, focus kept, and no jump when the
 * agent's own view takes over.
 */
export function expectContinuous(frames: readonly Frame[], title: string): void {
  const sent = frames.findIndex((frame) => frame.first)
  expect(sent, 'the first message shows in the conversation').toBeGreaterThanOrEqual(0)
  const after = frames.slice(sent)
  const covered = after.filter((frame) => frame.covering)
  expect(new Set(covered.map((frame) => frame.box)), 'one message box until the agent view takes over').toEqual(
    new Set([frames[0]?.box]),
  )
  expect(
    covered.some((frame) => /#agents\/[\da-f-]{36}$/.test(frame.hash) && frame.header.includes(title)),
    'the same box sits under the agent route and its name',
  ).toBe(true)
  const where = (bad: (frame: Frame) => boolean) =>
    after.flatMap((frame, index) =>
      bad(frame) ? [`${String(index)}/${String(after.length)} ${JSON.stringify(frame)}`] : [],
    )
  expect(
    where((frame) => frame.box < 0),
    'a message box in every frame',
  ).toEqual([])
  expect(
    where((frame) => !frame.first),
    'the first message in every frame',
  ).toEqual([])
  expect(
    where((frame) => frame.text === 0),
    'a column with something in it',
  ).toEqual([])
  expect(
    where((frame) => !frame.focused),
    'focus in the message box',
  ).toEqual([])
  const docked = covered.at(-1)?.boxTop ?? null
  const handed = after.filter((frame) => !frame.covering).map((frame) => frame.boxTop)
  expect(handed.length, 'the agent view takes over').toBeGreaterThan(0)
  for (const top of handed) {
    expect(Math.abs((top ?? 0) - (docked ?? 0)), 'the box stays put as the agent view takes over').toBeLessThanOrEqual(
      1,
    )
  }
}
