import { defineMod, type UiModApi } from '@seti/mod-api'
import { CalendarClock, CalendarDays } from 'lucide-react'
import { DayView } from './DayView.js'
import { RichStatusSettings } from './SettingsPage.js'
import { StatusCard, StatusMark } from './StatusCard.js'
import manifest from './seti-mod.json' with { type: 'json' }
import { listeningSource, useListening, type ListeningSource } from './useListening.js'
import { presenceSource, useNow, usePresence, type PresenceSource } from './usePresence.js'

/** Today as a page, for the phone's More and the palette, with touch-sized targets. */
const todayPage = (api: UiModApi, source: PresenceSource, music: ListeningSource) =>
  function TodayPage() {
    const now = useNow(1000)
    const settings = api.useSettings()
    const { presence, error, poll } = usePresence(source, now, settings)
    const heard = useListening(music, settings)
    return (
      <api.kit.Page title="Today" icon={CalendarDays}>
        {presence === undefined ? (
          <p className="text-muted-foreground">{error ?? 'Loading...'}</p>
        ) : (
          <DayView api={api} presence={presence} heard={heard} now={now} refresh={poll.refresh} place="page" />
        )}
      </api.kit.Page>
    )
  }

/** The status card above the EA, its rail mark, Today for the phone, and its own settings page. */
export const richStatusUi = defineMod({
  manifest,
  ui: (api) => {
    const source = presenceSource(api)
    const music = listeningSource(api)
    api.registerSidebarCard({
      id: 'card',
      view: function Card() {
        return <StatusCard api={api} source={source} music={music} />
      },
      compact: function Mark() {
        return <StatusMark api={api} source={source} music={music} />
      },
    })
    api.registerSection({ id: 'today', icon: CalendarDays, view: todayPage(api, source, music) })
    api.registerSettingsPage({
      icon: CalendarClock,
      keywords: 'calendar meeting status today spotify music listening',
      view: function Settings() {
        return (
          <RichStatusSettings
            api={api}
            music={music}
            onSelf={() => {
              source(Date.now()).refresh()
            }}
          />
        )
      },
    })
  },
})
