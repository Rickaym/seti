import { CircleQuestionMark, Moon } from 'lucide-react'
import { useId } from 'react'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { openGuide } from '@/components/shortcuts/guide-store'
import { useTheme } from '@/components/theme/theme-context'
import { Switch } from '@/components/ui/switch'

const LABEL = 'px-4.5 pt-3.5 pb-1 text-[0.71875rem] font-semibold text-muted-foreground'
const ROW = 'mx-2 flex min-h-7 w-[calc(100%-1rem)] items-center gap-2.5 rounded-lg px-2.5 text-left text-[0.8125rem]'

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
        <CircleQuestionMark className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">Shortcuts</span>
        <kbd className="font-sans text-xs text-muted-foreground">{chordLabel(CHORDS.guide)}</kbd>
      </button>
      <div className={ROW}>
        <Moon className="size-4 shrink-0 text-muted-foreground" />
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
