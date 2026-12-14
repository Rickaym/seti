import type { ModSignal, ModViewProps } from '@seti/mod-api'
import { Registry } from '@seti/shared'
import { useSyncExternalStore, type ComponentType } from 'react'

interface PlacedView {
  key: string
  /** What its error boundary calls it when it crashes. */
  name: string
  view: ComponentType<ModViewProps>
}

/** The parts of Settings, About that enabled mods add; About is listed only while one does. */
export const aboutParts = new Registry<PlacedView>('about part', (view) => view.key)

/** The views enabled mods add under the sidebar's sections, in the rail and the menu drawer. */
export const navBottomViews = new Registry<PlacedView>('navigation view', (view) => view.key)

interface SidebarCard {
  key: string
  /** The mod's id, which orders the cards. */
  mod: string
  name: string
  view: ComponentType
  compact: ComponentType | null
}

/** The most cards the sidebar shows; past it, the mods first by id keep theirs. */
const SIDEBAR_CARDS_MAX = 2

/** The cards enabled bundled mods place above the EA row of a wide screen's sidebar. */
export const sidebarCards = new Registry<SidebarCard>('sidebar card', (card) => card.key)

/** The cards the sidebar shows: the first two by mod id, whatever order the mods started in. */
export const shownSidebarCards = <T extends { mod: string }>(cards: readonly T[]): T[] =>
  [...cards].sort((a, b) => a.mod.localeCompare(b.mod)).slice(0, SIDEBAR_CARDS_MAX)

export const usePlacedViews = <T>(registry: Registry<T>): readonly T[] =>
  useSyncExternalStore(registry.subscribe, registry.list)

interface NewsEntry {
  key: string
  /** The settings page the news is on. */
  page: string
  news: ModSignal
}

/** What a control with a news dot adds to its name for screen readers. */
export const NEWS_DESCRIPTION = 'New in Seti since you last looked'

/** News a mod has for the user, which puts a dot on Settings and on the page it is on. */
export const newsEntries = new Registry<NewsEntry>('news', (entry) => entry.key)

function subscribeNews(listener: () => void): () => void {
  let inner: (() => void)[] = []
  const follow = () => {
    for (const stop of inner) {
      stop()
    }
    inner = newsEntries.list().map((entry) => entry.news.subscribe(listener))
  }
  follow()
  const outer = newsEntries.subscribe(() => {
    follow()
    listener()
  })
  return () => {
    outer()
    for (const stop of inner) {
      stop()
    }
  }
}

let newsPages: readonly string[] = []

function newsSnapshot(): readonly string[] {
  const pages = newsEntries.list().flatMap((entry) => (entry.news.get() ? [entry.page] : []))
  if (pages.join('\n') !== newsPages.join('\n')) {
    newsPages = pages
  }
  return newsPages
}

/** The settings pages with news waiting; their ways in carry a dot. */
export function useNewsPages(): readonly string[] {
  return useSyncExternalStore(subscribeNews, newsSnapshot)
}
