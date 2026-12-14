import type { TeamMember } from '@seti/shared'
import { EarOff, MicOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPatch, errorText } from '@/api'
import { ToggleButton } from '@/components/ToggleButton'
import { DEAFENED_HINT, MUTED_HINT } from '@/components/team/MemberMarks'
import { useTeamChat, useTeamChatStore } from '@/components/team/team-context'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'

/** The task's @handle in the group chat, which the user can rename, and its two toggles. */
export function TaskTeam({ taskId }: { taskId: string }) {
  const store = useTeamChatStore()
  const [fetched, setFetched] = useState<TeamMember | null>(null)
  const live = useTeamChat().members.find((found) => found.task_id === taskId)
  const member = fetched === null ? null : (live ?? fetched)
  const [handle, setHandle] = useState('')
  const [shownHandle, setShownHandle] = useState<string | null>(null)
  if (member !== null && member.handle !== shownHandle) {
    setShownHandle(member.handle)
    setHandle(member.handle)
  }

  useEffect(() => {
    let current = true
    apiGet<TeamMember>(`/team/members/${taskId}`)
      .then((found) => {
        if (current) {
          setFetched(found)
          store.upsertMember(found)
        }
      })
      .catch((e: unknown) => toast.error(errorText(e)))
    return () => {
      current = false
    }
  }, [taskId, store])

  const save = async (change: { handle?: string; deafened?: boolean; muted?: boolean }) => {
    try {
      const saved = await apiPatch<TeamMember>(`/team/members/${taskId}`, change)
      setFetched(saved)
      setHandle(saved.handle)
      store.upsertMember(saved)
    } catch (e) {
      toast.error(errorText(e))
      setHandle(member?.handle ?? '')
    }
  }

  if (member === null) {
    return <span className="text-muted-foreground">Loading...</span>
  }
  const rename = () => {
    const next = handle.trim().replace(/^@/, '').toLowerCase()
    if (next !== '' && next !== member.handle) {
      void save({ handle: next })
    } else {
      setHandle(member.handle)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-32 flex-1 items-center">
        <span className="text-muted-foreground">@</span>
        <Input
          value={handle}
          aria-label="Group chat handle"
          className="h-6 min-w-0 px-1 text-xs"
          onChange={(e) => {
            setHandle(e.target.value)
          }}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              rename()
            }
          }}
        />
      </div>
      <div className="flex items-center gap-1">
        <ToggleButton
          pressed={member.deafened}
          onPressedChange={(deafened) => void save({ deafened })}
          icon={EarOff}
          label="Deafen"
          hint={DEAFENED_HINT}
        />
        <ToggleButton
          pressed={member.muted}
          onPressedChange={(muted) => void save({ muted })}
          icon={MicOff}
          label="Mute"
          hint={MUTED_HINT}
        />
      </div>
    </div>
  )
}
