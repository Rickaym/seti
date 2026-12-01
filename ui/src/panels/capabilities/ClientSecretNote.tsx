import type { McpServer, McpServerChange } from '@seti/shared'
import { Loader2, Save } from 'lucide-react'
import { useState, type SyntheticEvent } from 'react'
import { apiPut, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'

/** The card's note for a server whose own OAuth client needs a secret Claude Code does not hold. */
export function ClientSecretNote({
  server,
  repoId,
  onSaved,
}: {
  server: McpServer
  repoId: string | undefined
  onSaved: () => void
}) {
  const [secret, setSecret] = useState('')
  const [saving, setSaving] = useState(false)

  const save = async (event: SyntheticEvent) => {
    event.preventDefault()
    setSaving(true)
    try {
      const body = { client_secret: secret, ...(repoId === undefined ? {} : { repo_id: repoId }) }
      await apiPut<McpServerChange>(`/mcp/${encodeURIComponent(server.name)}/client-secret`, body)
      setSecret('')
      toast.success(`Stored the client secret of ${server.name}; sign in now`)
      onSaved()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2 px-3 pb-2 pl-9 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:pl-4"
      onSubmit={(event) => void save(event)}
    >
      <Hint text="Its sign-in needs the secret of the OAuth client it was added with. Copy it from that client in your provider's console; Seti stores it with Claude Code and never shows it again.">
        <span className="bg-warning/20 px-1.5 py-0.5 max-md:col-span-2 max-md:justify-self-start">
          Client secret missing.
        </span>
      </Hint>
      <Input
        aria-label={`Client secret for ${server.name}`}
        type="password"
        autoComplete="off"
        placeholder="Client secret"
        className="h-8 w-56 max-md:h-11 max-md:w-full"
        value={secret}
        onChange={(event) => {
          setSecret(event.target.value)
        }}
      />
      <Button type="submit" size="xs" className="max-md:h-11" disabled={saving || secret.trim() === ''}>
        {saving ? <Loader2 className="animate-spin" /> : <Save />}
        Save
      </Button>
    </form>
  )
}
