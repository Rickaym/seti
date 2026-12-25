import type { CommandGroup, CommandInfo, ModelEntry, SubagentInfo } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { Reveal } from '@/components/motion/Reveal'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { PluginTag } from './RuntimeTag'

const GROUP_OPEN_LIMIT = 15

const NAME_COLUMNS = {
  wide: 'grid-cols-[minmax(0,20rem)_minmax(0,1fr)] max-md:grid-cols-1',
  narrow: 'grid-cols-[minmax(0,13rem)_minmax(0,1fr)] max-md:grid-cols-1',
}

function NameRow({
  name,
  meta,
  description,
  width = 'wide',
}: {
  name: string
  meta: string
  description: string
  width?: keyof typeof NAME_COLUMNS
}) {
  return (
    <li className={cn('grid gap-x-4 border-b border-border px-3 py-1.5 last:border-b-0', NAME_COLUMNS[width])}>
      <div className="min-w-0">
        <div className="font-medium break-words">{name}</div>
        {meta !== '' && <div className="text-meta break-words text-muted-foreground">{meta}</div>}
      </div>
      <Hint slow text={description}>
        <p className="line-clamp-2 text-muted-foreground">{description === '' ? '-' : description}</p>
      </Hint>
    </li>
  )
}

function commandMeta(command: CommandInfo): string {
  const aliases = command.aliases.map((alias) => `/${alias}`).join(' ')
  return [command.argument_hint, aliases === '' ? '' : `aka ${aliases}`].filter((part) => part !== '').join('  ')
}

export function CommandList({ commands }: { commands: CommandInfo[] }) {
  if (commands.length === 0) {
    return <CardNote>No matching commands.</CardNote>
  }
  return (
    <ul>
      {commands.map((command) => (
        <NameRow
          key={command.name}
          name={`/${command.name}`}
          meta={commandMeta(command)}
          description={command.description}
        />
      ))}
    </ul>
  )
}

function Group({ group, forceOpen }: { group: CommandGroup; forceOpen: boolean }) {
  const [open, setOpen] = useState(group.commands.length <= GROUP_OPEN_LIMIT)
  const shown = open || forceOpen
  return (
    <div className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={shown}
        className="flex w-full items-center gap-1.5 bg-muted/40 px-3 py-1.5 text-left font-semibold hover:bg-accent"
        onClick={() => {
          setOpen(!shown)
        }}
      >
        <ChevronRight className={cn('size-3.5 text-muted-foreground', CHEVRON_TURN, shown && 'rotate-90')} />
        {group.prefix ?? 'Standalone skills'}
        <span className="font-normal text-muted-foreground">{group.commands.length}</span>
        {group.prefix !== null && <PluginTag />}
      </button>
      <Reveal open={shown}>
        <CommandList commands={group.commands} />
      </Reveal>
    </div>
  )
}

export function SkillGroups({ groups, forceOpen }: { groups: CommandGroup[]; forceOpen: boolean }) {
  if (groups.length === 0) {
    return <CardNote>No matching skills.</CardNote>
  }
  return (
    <div>
      {groups.map((group) => (
        <Group key={group.prefix ?? ''} group={group} forceOpen={forceOpen} />
      ))}
    </div>
  )
}

export function SubagentList({ agents }: { agents: SubagentInfo[] }) {
  if (agents.length === 0) {
    return <CardNote>No subagents.</CardNote>
  }
  return (
    <ul>
      {agents.map((agent) => (
        <NameRow
          key={agent.name}
          name={agent.name}
          meta={agent.model ?? 'default model'}
          description={agent.description}
          width="narrow"
        />
      ))}
    </ul>
  )
}

export function ModelList({ models }: { models: ModelEntry[] }) {
  if (models.length === 0) {
    return <CardNote>No models.</CardNote>
  }
  return (
    <ul>
      {models.map((model) => (
        <NameRow
          key={model.value}
          name={model.display_name}
          meta={model.value}
          description={model.description}
          width="narrow"
        />
      ))}
    </ul>
  )
}
