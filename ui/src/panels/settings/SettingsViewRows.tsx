import { CircleQuestionMark, Moon } from 'lucide-react'
import { useId } from 'react'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { openGuide } from '@/components/shortcuts/guide-store'
import { useTheme } from '@/components/theme/theme-context'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { NAV_ICON, NAV_ROW } from '@/shell/calm/nav-row'

const LABEL = 'px-4.5 pt-3.5 pb-1 text-meta font-semibold text-muted-foreground'
const ROW = cn(NAV_ROW, 'mx-2 flex w-[calc(100%-1rem)] items-center text-left')

/** The desktop settings list's View group: Shortcuts and Dark mode, as on the phone's More. */
export function SettingsViewRows() {
  const { scheme, setMode } = useTheme()
  const darkId = useId()
  return (
    <div role="group" aria-label="View" className="pb-3">
      <div className={LABEL}>View</div>
      <button
        type="button"
        aria-label="Shortcuts"
        aria-keyshortcuts={chordAria(CHORDS.guide)}
        className={`focus-ring-inset ${ROW} hover:bg-accent`}
        onClick={openGuide}
      >
        <CircleQuestionMark className={NAV_ICON} />
        <span className="min-w-0 flex-1 truncate">Shortcuts</span>
        <kbd className="font-sans text-meta text-muted-foreground">{chordLabel(CHORDS.guide)}</kbd>
      </button>
      <div className={ROW}>
        <Moon className={NAV_ICON} />
        <span id={darkId} className="min-w-0 flex-1 truncate">
          Dark mode
        </span>
        <Switch
          size="sm"
          aria-labelledby={darkId}
          checked={scheme === 'dark'}
          onCheckedChange={(dark) => {
            setMode(dark ? 'dark' : 'light')
          }}
        />
      </div>
    </div>
  )
}
