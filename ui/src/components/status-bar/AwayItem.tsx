import type { AwayMode, AwayState } from '@seti/shared'
import { Plane } from 'lucide-react'
import { useContext, useRef, useState } from 'react'
import { AwayModeChoice } from '@/components/away/AwayModeChoice'
import { CalmWord, ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { RowContext } from '@/components/status-bar/tone'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { pickAwayMode, untilLabel, useAway, useAwayToggle } from '@/hooks/useAway'
import { showMissed } from '@/panels/requests/reveal-missed'

const MODE_LINES: Record<AwayMode, string> = {
  hold: 'Seti allows nothing while you are away.',
  flow: 'Seti allows once the calls it can prove are low-stakes and holds the rest.',
}

const OFF_HINT = (
  <ItemHint title="Away: off">
    <span>Turn on before you step out: Seti answers agents' requests with your away message, in Hold or Flow.</span>
  </ItemHint>
)

/**
 * Away while off: a tap opens Hold or Flow and Turn on, so the mode is picked as it turns on.
 * As a row of the Status list the row anchors the choice, and the list stays open until Turn on.
 */
function TurnOn({ away, busy, onTurnOn }: { away: AwayState; busy: boolean; onTurnOn: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const turnOn = useRef<HTMLButtonElement>(null)
  const row = useContext(RowContext)
  const item = (
    <StatusBarItem
      label="Away off"
      name="Away"
      tone="muted"
      keepsList
      onClick={() => {
        setOpen(true)
      }}
      tooltip={OFF_HINT}
    >
      <Plane className="size-3.5" />
      <CalmWord>Away</CalmWord>
    </StatusBarItem>
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {row === null ? (
        <PopoverTrigger asChild>{item}</PopoverTrigger>
      ) : (
        <PopoverAnchor asChild>
          <div>{item}</div>
        </PopoverAnchor>
      )}
      <PopoverContent
        side="top"
        align="start"
        className="grid w-72 gap-2 p-3 text-sm"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          turnOn.current?.focus()
        }}
      >
        <AwayModeChoice value={away.mode} hintSide="top" onChange={(mode) => void pickAwayMode(mode)} />
        <p className="text-xs text-muted-foreground">{MODE_LINES[away.mode]}</p>
        <Button
          ref={turnOn}
          size="sm"
          disabled={busy}

          onClick={() => {
            setOpen(false)
            void onTurnOn()
            row?.onPick()
          }}
        >
          <Plane />
          Turn on
        </Button>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Away from the status bar: off, a tap picks Hold or Flow and turns it on; on, it is marked so it
 * is never left on by accident, and a tap turns it off and opens what Seti answered meanwhile.
 */
export function AwayItem() {
  const away = useAway()
  const { busy, toggle } = useAwayToggle()
  if (away === undefined) {
    return null
  }
  if (!away.on) {
    return <TurnOn away={away} busy={busy} onTurnOn={async () => toggle(true, away.hours)} />
  }
  const until = untilLabel(away.until)
  const word = away.mode === 'flow' ? 'Away Flow' : 'Away'
  const back = async () => {
    await toggle(false)
    await showMissed()
  }
  return (
    <StatusBarItem
      label={until === null ? `${word} on` : `${word} on until ${until}`}
      name="Away"
      tone="warning"
      onClick={busy ? undefined : () => void back()}
      tooltip={
        <ItemHint title={until === null ? `${word}: on` : `${word}: on until ${until}`}>
          <span>
            {MODE_LINES[away.mode]} Click when you are back: what Seti answered waits in Requests, under Missed.
          </span>
        </ItemHint>
      }
    >
      <Plane className="size-3.5" />
      <span>{until === null ? word : `${word} until ${until}`}</span>
    </StatusBarItem>
  )
}
