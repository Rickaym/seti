import { Check, HardDrive } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  canvasMeasure,
  checkInstalled,
  familyName,
  faceKey,
  TERMINAL_FONTS,
  terminalFace,
  type TerminalFace,
} from './terminal-face'

const ROW = 'h-10 w-full justify-start gap-2 px-3 pointer-coarse:h-11'

const REFUSALS = {
  missing: 'Not found on this device. The terminal keeps its current font.',
  proportional: 'Not monospaced, so it cannot fill even terminal cells. The terminal keeps its current font.',
}

function FaceRow({ face, label, chosen }: { face: TerminalFace; label: string; chosen: boolean }) {
  return (
    <Button
      role="radio"
      aria-checked={chosen}
      variant={chosen ? 'secondary' : 'ghost'}
      className={ROW}
      onClick={() => {
        terminalFace.set(face)
      }}
    >
      <Check className={cn(!chosen && 'invisible')} />
      {label}
    </Button>
  )
}

/** A family installed on this device, used once it is found and monospaced. */
function InstalledFont({ face }: { face: TerminalFace }) {
  const [typed, setTyped] = useState(face.kind === 'installed' ? face.family : '')
  const [refusal, setRefusal] = useState<string | null>(null)
  const use = () => {
    const family = familyName(typed)
    if (family === null) {
      return
    }
    const found = checkInstalled(family, canvasMeasure())
    setRefusal(found === 'ok' ? null : REFUSALS[found])
    if (found === 'ok') {
      terminalFace.set({ kind: 'installed', family })
    }
  }
  return (
    <form
      className="flex flex-col gap-1.5 border-t border-border pt-3"
      onSubmit={(event) => {
        event.preventDefault()
        use()
      }}
    >
      <label htmlFor="terminal-installed-font" className="flex items-center gap-2 text-ui font-medium">
        <HardDrive className="size-4 text-muted-foreground" />
        Installed font
      </label>
      <div className="flex gap-2">
        <Input
          id="terminal-installed-font"
          value={typed}
          maxLength={100}
          placeholder="Family name, such as Hack"
          aria-invalid={refusal !== null}
          aria-describedby={refusal === null ? undefined : 'terminal-installed-font-refusal'}
          className="pointer-coarse:h-11"
          onChange={(event) => {
            setTyped(event.target.value)
            setRefusal(null)
          }}
        />
        <Button type="submit" variant="outline" className="pointer-coarse:h-11" disabled={familyName(typed) === null}>
          <Check />
          Use
        </Button>
      </div>
      {refusal !== null && (
        <p id="terminal-installed-font-refusal" role="status" className="text-meta text-destructive">
          {refusal}
        </p>
      )}
    </form>
  )
}

/** The terminal font for this device: one Seti serves, or one installed here. */
export function TerminalFontDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const face = useSyncExternalStore(terminalFace.subscribe, terminalFace.get)
  const chosen = faceKey(face)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Terminal font</DialogTitle>
        </DialogHeader>
        <p className="text-meta text-muted-foreground">
          On this device, for every terminal. Icons still draw from Nerd Font symbols.
        </p>
        <div role="radiogroup" aria-label="Terminal font" className="flex flex-col gap-0.5">
          {TERMINAL_FONTS.map((font) => (
            <FaceRow key={font.id} face={{ kind: 'bundled', font }} label={font.name} chosen={chosen === font.id} />
          ))}
          {face.kind === 'installed' && <FaceRow face={face} label={face.family} chosen />}
        </div>
        <InstalledFont face={face} />
      </DialogContent>
    </Dialog>
  )
}
