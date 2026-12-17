import { TERMINAL_ALIASES_MAX, type TerminalAliases, type TerminalAliasesFinding } from '@seti/shared'
import { Check, SquareTerminal } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'

const kb = (size: number) => (size / 1024).toFixed(1)

const findingText = (findings: readonly TerminalAliasesFinding[]) => {
  const lines = [...new Set(findings.map((finding) => finding.line))]
  return `Line ${lines.join(', ')} looks like a credential. These terminals run in the agent's sandbox; keep tokens out of this file.`
}

/** The user's aliases file for agents' terminals: a plain editor with Save. */
export function TerminalAliasesEditor() {
  const [saved, setSaved] = useState<TerminalAliases | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    apiGet<TerminalAliases>('/agent-terminal/aliases')
      .then((loaded) => {
        setSaved(loaded)
        setText(loaded.text)
      })
      .catch((e: unknown) => toast.error(errorText(e)))
  }, [])
  const size = new TextEncoder().encode(text).length
  const save = () => {
    setBusy(true)
    apiPut<TerminalAliases>('/agent-terminal/aliases', { text })
      .then((next) => {
        setSaved(next)
        setText(next.text)
        if (next.findings.length === 0) {
          toast.success(next.size === 0 ? 'Aliases removed' : 'Aliases saved')
        }
      })
      .catch((e: unknown) => toast.error(errorText(e)))
      .finally(() => {
        setBusy(false)
      })
  }
  return (
    <section className="flex flex-col gap-1.5">
      <label htmlFor="agent-terminal-aliases" className="flex items-center gap-2 text-ui font-medium">
        <SquareTerminal className="size-4 text-muted-foreground" />
        Aliases
      </label>
      <p className="text-meta text-muted-foreground">
        Aliases, functions and prompt settings, in bash or zsh. Not for tokens or exported secrets.
      </p>
      <FindableTextarea
        id="agent-terminal-aliases"
        value={text}
        rows={8}
        spellCheck={false}
        disabled={saved === null}
        aria-invalid={size > TERMINAL_ALIASES_MAX}
        placeholder={"alias gs='git status'\nexport EDITOR=nvim"}
        className="max-h-72 min-h-32 font-mono"
        onChange={(event) => {
          setText(event.target.value)
        }}
      />
      {saved !== null && saved.findings.length > 0 && (
        <p role="status" className="text-meta text-warning">
          {findingText(saved.findings)}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-meta text-muted-foreground">
          {kb(size)} of {kb(TERMINAL_ALIASES_MAX)} KB
        </span>
        <Button
          className="pointer-coarse:h-11"
          disabled={saved === null || busy || text === saved.text || size > TERMINAL_ALIASES_MAX}
          onClick={save}
        >
          <Check />
          Save
        </Button>
      </div>
    </section>
  )
}
