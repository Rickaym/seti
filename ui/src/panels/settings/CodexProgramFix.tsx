import { Download, FolderPen, RotateCw } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { CodexRowProps } from './CodexAdvanced'
import { SettingRow } from './layout'

interface FixProps extends CodexRowProps {
  retry: () => Promise<void>
  /** Opens Advanced on the Own program field. */
  changePath: () => void
}

/**
 * The program the user named does not run the pinned version: why, and the two fixes, Seti's own
 * copy or a program of that version. Only the user presses them; the EA and agents are refused.
 */
export function CodexProgramFix({ status, busy, put, retry, changePath }: FixProps) {
  const { pinned } = status
  return (
    <SettingRow
      label="Own program"
      stack
      description={
        <span data-testid="codex-program-fix">
          <span className="text-destructive">{status.failure?.message}.</span> Codex agents cannot start until you use
          Seti&apos;s own Codex {pinned}, which it installs and checks, or name a program of that version.
        </span>
      }
    >
      <Hint text={`Clear the program you named; Seti installs Codex ${pinned} and checks it`}>
        <Button size="sm" disabled={busy} onClick={() => void put({ program: null })}>
          <Download />
          Seti&apos;s Codex
        </Button>
      </Hint>
      <Hint text={`Name a codex program that reports ${pinned}`}>
        <Button variant="outline" size="sm" disabled={busy} onClick={changePath}>
          <FolderPen />
          Change path
        </Button>
      </Hint>
      <Hint text="Check the program you named again">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void retry()}>
          <RotateCw />
          Retry
        </Button>
      </Hint>
    </SettingRow>
  )
}
