import type { CredentialProfile } from '@seti/shared'
import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { InlineEdit } from '@/components/InlineEdit'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { validName } from './summary'

export function BuiltinBadge() {
  return (
    <Hint text="Agents use it unless their details choose another set. It cannot be renamed or deleted.">
      <span className="relative shrink-0 border border-border px-1 text-2xs font-medium text-muted-foreground uppercase">
        Built-in
      </span>
    </Hint>
  )
}

/** A profile's name as its page title, renamed in place unless it is the built-in one. */
export function ProfileTitle({ profile, onRenamed }: { profile: CredentialProfile; onRenamed: () => void }) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)

  const commit = async (next: string | null) => {
    if (next === null) {
      setEditing(false)
      return
    }
    const valid = validName(next)
    if (valid === null) {
      return
    }
    setSaving(true)
    try {
      await apiPatch<CredentialProfile>(`/credentials/profiles/${profile.id}`, { name: valid })
      toast.success(`Renamed to ${valid}`, { phoneQuiet: true })
      setEditing(false)
      onRenamed()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  if (editing) {
    return (
      <InlineEdit
        value={profile.name}
        label="Name"
        readOnly={saving}
        maxLength={40}
        className="w-80 text-lg font-semibold max-md:w-full max-md:text-base md:text-lg"
        onDone={(next) => void commit(next)}
      />
    )
  }
  return (
    <div className="flex min-w-0 items-center gap-2">
      <h2 className="min-w-0 truncate text-lg font-semibold max-md:text-base">{profile.name}</h2>
      {profile.builtin ? (
        <BuiltinBadge />
      ) : (
        <Hint text="Rename; its agents keep it">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Rename credential"
            className="-ml-1 shrink-0 text-muted-foreground"
            onClick={() => {
              setEditing(true)
            }}
          >
            <Pencil />
          </Button>
        </Hint>
      )}
    </div>
  )
}
