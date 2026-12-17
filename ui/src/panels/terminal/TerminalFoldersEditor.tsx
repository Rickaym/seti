import { TERMINAL_FOLDERS_MAX, type TerminalFolder, type TerminalFolders } from '@seti/shared'
import { FolderOpen, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'

function FolderRow({ folder, onRemove, busy }: { folder: TerminalFolder; onRemove: () => void; busy: boolean }) {
  return (
    <li className="flex items-center gap-2 border-b border-border py-1.5 last:border-b-0">
      <div className="min-w-0 flex-1">
        <Hint text={folder.path} slow>
          <div className="truncate font-mono text-meta">{folder.path}</div>
        </Hint>
        {folder.problem !== null && <p className="text-meta text-muted-foreground">Left out: it {folder.problem}.</p>}
        {folder.secret_names.length > 0 && (
          <p className="text-meta text-warning">Looks like keys inside: {folder.secret_names.join(', ')}</p>
        )}
      </div>
      <Hint text={`Remove ${folder.path}`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${folder.path}`}
          className="touch-hit shrink-0"
          disabled={busy}
          onClick={onRemove}
        >
          <X />
        </Button>
      </Hint>
    </li>
  )
}

/** Folders and files of the user's own that agents' terminals show read-only; none at first. */
export function TerminalFoldersEditor() {
  const [folders, setFolders] = useState<TerminalFolder[] | null>(null)
  const [unsandboxed, setUnsandboxed] = useState(0)
  const [typed, setTyped] = useState('')
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    apiGet<TerminalFolders>('/agent-terminal/folders')
      .then((loaded) => {
        setFolders(loaded.folders)
        setUnsandboxed(loaded.unsandboxed_agents)
      })
      .catch((e: unknown) => toast.error(errorText(e)))
  }, [])
  const put = async (paths: string[]) => {
    setBusy(true)
    try {
      const saved = await apiPut<TerminalFolders>('/agent-terminal/folders', { paths })
      setFolders(saved.folders)
      setUnsandboxed(saved.unsandboxed_agents)
      setRefusal(null)
      return true
    } catch (e) {
      setRefusal(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const paths = (folders ?? []).map((folder) => folder.path)
  const add = () => {
    const path = typed.trim()
    if (path !== '') {
      void put([...paths, path]).then((done) => {
        if (done) {
          setTyped('')
        }
      })
    }
  }
  return (
    <section className="flex flex-col gap-1.5">
      <label htmlFor="agent-terminal-folder" className="flex items-center gap-2 text-ui font-medium">
        <FolderOpen className="size-4 text-muted-foreground" />
        Folders
      </label>
      <p className="text-meta text-muted-foreground">
        Your tools, their config and plugins, shown read-only at the same place. A path under ~ shows in the terminal's
        home.
      </p>
      {unsandboxed > 0 && (
        <p className="text-meta text-muted-foreground">
          {unsandboxed === 1 ? 'One agent runs' : `${String(unsandboxed)} agents run`} outside the sandbox and can
          already read and write anything you can, these folders included.
        </p>
      )}
      {folders !== null && folders.length > 0 && (
        <ul aria-label="Folders agents' terminals show" className="flex flex-col">
          {folders.map((folder) => (
            <FolderRow
              key={folder.path}
              folder={folder}
              busy={busy}
              onRemove={() => {
                void put(paths.filter((path) => path !== folder.path))
              }}
            />
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <Input
          id="agent-terminal-folder"
          value={typed}
          maxLength={1024}
          placeholder="~/.config/nvim"
          aria-invalid={refusal !== null}
          aria-describedby={refusal === null ? undefined : 'agent-terminal-folder-refusal'}
          className="font-mono pointer-coarse:h-11"
          disabled={folders === null || paths.length >= TERMINAL_FOLDERS_MAX}
          onChange={(event) => {
            setTyped(event.target.value)
            setRefusal(null)
          }}
        />
        <Button type="submit" variant="outline" className="pointer-coarse:h-11" disabled={busy || typed.trim() === ''}>
          <Plus />
          Add
        </Button>
      </form>
      {refusal !== null && (
        <p id="agent-terminal-folder-refusal" role="status" className="text-meta text-destructive">
          {refusal}
        </p>
      )}
    </section>
  )
}
