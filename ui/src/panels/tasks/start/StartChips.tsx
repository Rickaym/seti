import type { ContextPack } from '@seti/shared'
import { LayoutGrid, ShieldCheck, ShieldOff, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { Hint } from '@/components/Hint'
import { OptionSelect } from '@/components/OptionSelect'
import { useSystem } from '@/hooks/useSystem'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { cn } from '@/lib/utils'

const NO_ROLE = ''

/** A fact about the new agent under the box, or a toggle when the user may change it. */
const CHIP =
  'inline-flex h-7 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs text-muted-foreground pointer-coarse:h-11 [&_svg]:size-3.5'

/** Role packs, the ones a start may name. */
function useRoles(): ContextPack[] {
  const [roles, setRoles] = useState<ContextPack[]>([])
  useEffect(() => {
    apiGet<ContextPack[]>('/context/packs').then(
      (packs) => {
        setRoles(packs.filter((pack) => pack.kind === 'role'))
      },
      () => {
        setRoles([])
      },
    )
  }, [])
  return roles
}

/** The role the new agent works under; hidden until the user has a role. */
export function RolePick({
  role,
  onChange,
  disabled,
}: {
  role: string | null
  onChange: (role: string | null) => void
  disabled: boolean
}) {
  const roles = useRoles()
  if (roles.length === 0) {
    return null
  }
  const choices = [
    { value: NO_ROLE, label: 'No role' },
    ...roles.map((pack) => ({ value: pack.name, label: pack.name })),
  ]
  return (
    <Hint text="The standing brief it works under; a role's model applies unless you pick one" side="top">
      <span className="min-w-0">
        <OptionSelect
          label="Role"
          size="sm"
          icon={<UserRound aria-hidden className="size-3.5" />}
          value={role ?? NO_ROLE}
          choices={choices}
          disabled={disabled}
          onChange={(next) => {
            onChange(next === NO_ROLE ? null : next)
          }}
        />
      </span>
    </Hint>
  )
}

/** Sandboxed or not, as a chip the user turns off for this start; hidden while sandboxing is off. */
export function SandboxChip({
  on,
  onChange,
  canChange,
  disabled,
}: {
  on: boolean
  onChange: (on: boolean) => void
  canChange: boolean
  disabled: boolean
}) {
  if (!(useSystem().data?.sandbox.enabled ?? true)) {
    return null
  }
  if (!canChange) {
    return (
      <span className={CHIP}>
        <ShieldCheck aria-hidden />
        Sandboxed
      </span>
    )
  }
  return (
    <Hint
      text={
        on
          ? 'Sandboxed: it sees only its folders and reaches only the listed hosts. Click to start it without.'
          : 'Unsandboxed: it runs on the host with your access. Click to sandbox it.'
      }
    >
      <button
        type="button"
        aria-label="Sandbox"
        aria-pressed={on}
        disabled={disabled}
        className={cn(CHIP, 'focus-ring hover:bg-accent hover:text-foreground disabled:opacity-50')}
        onClick={() => {
          onChange(!on)
        }}
      >
        {on ? <ShieldCheck aria-hidden /> : <ShieldOff aria-hidden />}
        {on ? 'Sandboxed' : 'Unsandboxed'}
      </button>
    </Hint>
  )
}

/** The workspace it joins, when there is more than one to join. */
export function WorkspaceChip() {
  const { workspaces, current } = useCurrentWorkspace()
  if (workspaces.length < 2 || current === null) {
    return null
  }
  return (
    <span className={CHIP}>
      <LayoutGrid aria-hidden />
      Workspace {current.name}
    </span>
  )
}
