import { defineMod, type ModSignal, type UiModApi } from '@seti/mod-api'
import type { ComponentType } from 'react'
import { ReleaseItem } from './ReleaseItem'
import { WhatsNewBody } from './WhatsNewBody'
import { type WhatsNew, WhatsNewContext } from './mod-context'
import { releaseNotice, type WhatsNewStatus } from './release-notice'
import manifest from './seti-mod.json' with { type: 'json' }

/** The version only changes when Seti restarts, so a slow poll finds a deploy soon enough. */
const STATUS_POLL_MS = 5 * 60_000

const inContext = (whatsNew: WhatsNew, View: ComponentType) =>
  function WhatsNewView() {
    return (
      <WhatsNewContext.Provider value={whatsNew}>
        <View />
      </WhatsNewContext.Provider>
    )
  }

/** News while a deploy brought unopened features or fixes, or a newer release waits undismissed. */
const news = ({ status }: WhatsNew): ModSignal => ({
  subscribe: status.subscribe,
  get: () => {
    const data = status.getSnapshot().data
    return (data?.unseen ?? 0) > 0 || releaseNotice(data?.update ?? null, data?.dismissed_release ?? null) !== null
  },
})

/** What changed in Seti, in Settings, About, with a dot on the way there while news waits. */
export const whatsNewUi = defineMod({
  manifest,
  ui: (api: UiModApi) => {
    const whatsNew = { api, status: api.poll<WhatsNewStatus>('/status', STATUS_POLL_MS) }
    api.registerView({ id: 'changes', view: inContext(whatsNew, WhatsNewBody) })
    api.registerStatusBarItem({ id: 'release', view: inContext(whatsNew, ReleaseItem) })
    api.registerNews({ view: 'changes', news: news(whatsNew) })
  },
})
