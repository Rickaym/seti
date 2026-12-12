import type { AgentColor } from '@seti/shared'
import type { ReactNode } from 'react'
import { Planet } from '@/components/Planet'
import { useNarrow } from '@/hooks/useMedia'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { fadeIn, typeIn } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { CalmPhoneBack } from '@/panels/tasks/PhoneBack'
import { CalmHeaderRow, Crumb } from '@/panels/tasks/calm/CalmAgentHeader'
import { CalmPhoneRow } from '@/panels/tasks/calm/CalmPhoneHeader'

const NAME = 'min-w-0 truncate font-heading text-subheading'

/** Fades a part in as it mounts, such as the crumb once the page reads as the agent. */
const fadeOnMount = (element: HTMLElement | null) => {
  if (element !== null) {
    fadeIn(element)
  }
}

/** Types a name in as it mounts; keyed by the name, so each new name types once. */
const typeOnMount = (element: HTMLElement | null) => {
  if (element !== null) {
    typeIn(element, element.textContent.length)
  }
}

/** The new agent's name: "New agent", quiet while Seti names it, then the name typed in. */
function Name({ launched, title }: { launched: boolean; title: string | null }) {
  if (title === null) {
    return (
      <h2 className={cn(NAME, 'transition-colors duration-300', launched && 'text-muted-foreground')}>New agent</h2>
    )
  }
  return (
    <h2 key={title} ref={typeOnMount} className={NAME}>
      {title}
    </h2>
  )
}

interface StartHeaderProps {
  launched: boolean
  /** The name Seti gave the agent, once it has one. */
  title: string | null
  /** The agent's colour once it exists, for the planet its own header shows once it starts. */
  color: AgentColor | null
  /** Tools of the empty page, such as Import, which leave once the message is sent. */
  tools: ReactNode
}

/**
 * The start page's header in the agent header's own row and height, so the name lands where
 * the agent's view shows it, with the workspace as its crumb.
 */
export function StartHeader({ launched, title, color, tools }: StartHeaderProps) {
  const narrow = useNarrow()
  const workspace = useCurrentWorkspace().current?.name ?? null
  const name = <Name launched={launched} title={title} />
  const shownTools = launched ? null : tools
  const planet = launched && <Planet state="running" color={color} size="header" label={null} />
  if (narrow) {
    return (
      <CalmPhoneRow
        planet={planet}
        back={<CalmPhoneBack />}
        title={name}
        line={
          launched && (
            <span ref={fadeOnMount} className="truncate text-xs text-muted-foreground">
              {['Starting', workspace].filter((part) => part !== null).join(' \u00b7 ')}
            </span>
          )
        }
        tools={shownTools}
      />
    )
  }
  return (
    <CalmHeaderRow
      planet={planet}
      crumbs={
        launched &&
        workspace !== null && (
          <span ref={fadeOnMount} className="flex min-w-0 shrink-0 items-center gap-2">
            <Crumb>{workspace}</Crumb>
          </span>
        )
      }
      title={name}
      tools={shownTools}
    />
  )
}
