import { Search } from 'lucide-react'
import { openPalette } from '@/components/palette/palette-store'
import { useRegisteredCommands } from '@/components/palette/useCommands'
import { CalmGuideDialog, CalmGuideList } from '@/components/shortcuts/CalmGuide'
import { guideGroups } from '@/components/shortcuts/guide'
import { setGuideOpen, useGuideOpen } from '@/components/shortcuts/guide-store'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useCoarsePointer } from '@/hooks/useMedia'
import { useMods } from '@/hooks/useMods'

const TITLE = 'Shortcuts'

/** Touch gestures on a touch screen, the keys unless a phone lacks a keyboard, then the legend. */
function GuideList({ keys = true }: { keys?: boolean }) {
  const commands = useRegisteredCommands()
  const mods = useMods().data?.mods ?? []
  const rows = mods.flatMap((mod) => (mod.running ? (mod.manifest?.contributes.shortcuts ?? []) : []))
  const groups = keys ? guideGroups(commands, rows) : []
  const touch = useCoarsePointer()
  return <CalmGuideList groups={groups} touch={touch} />
}

/** The guide: a dialog on a wide screen, a sheet with a way into the palette on a phone. */
export function ShortcutGuideSheet({ narrow }: { narrow: boolean }) {
  const open = useGuideOpen()
  const touch = useCoarsePointer()
  if (!narrow) {
    return (
      <CalmGuideDialog open={open} title={TITLE} onOpenChange={setGuideOpen}>
        <GuideList />
      </CalmGuideDialog>
    )
  }
  return (
    <Sheet open={open} onOpenChange={setGuideOpen}>
      <SheetContent side="bottom" className="max-h-[85dvh] gap-3 overflow-y-auto p-4 md:mx-auto md:max-w-md">
        <SheetTitle>{TITLE}</SheetTitle>
        <SheetDescription className="sr-only">Keys, status shapes and status bar items</SheetDescription>
        <Button
          variant="outline"
          className="justify-start"
          onClick={() => {
            setGuideOpen(false)
            openPalette()
          }}
        >
          <Search />
          Open command palette
        </Button>
        <GuideList keys={!touch} />
      </SheetContent>
    </Sheet>
  )
}
