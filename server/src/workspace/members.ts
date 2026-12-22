import { agentTexts, clip, type MessageRow, oneLine, roleLabel, rowEvents, type TeamMember } from '@seti/shared'
import { messages } from '../db.js'
import { packForDisplay } from '../seti-guide.js'
import { rolePacksByTask } from '../store/context.js'
import { teamRoster } from '../team.js'

const LINE_CHARS = 140
const ROLE_CHARS = 80
const RECENT_ROWS = 40

interface MemberLine {
  task_id: string
  handle: string
  title: string
  status: string
  deafened: boolean
  muted: boolean
  role: string | null
  working_on: string
}

export interface Roster {
  active: MemberLine[]
  inactive: number
}

/** The first line of the agent's latest words, as a hint of what the task is doing. */
export function latestLine(rows: readonly MessageRow[]): string | null {
  for (const row of rows.toReversed()) {
    const texts = agentTexts(rowEvents(row))
    if (texts.length > 0) {
      const line = texts
        .join(' ')
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part !== '')
      if (line !== undefined) {
        return clip(line, LINE_CHARS)
      }
    }
  }
  return null
}

/** What a member works on: its latest words, or only its title while the user has it muted. */
export function workingOn(member: Pick<TeamMember, 'title' | 'muted'>, rows: readonly MessageRow[]): string {
  return member.muted ? member.title : (latestLine(rows) ?? member.title)
}

async function lineOf(member: TeamMember, roles: ReadonlyMap<string, string>): Promise<MemberLine> {
  const rows = member.muted ? [] : (await messages.page(member.task_id, RECENT_ROWS)).messages
  return {
    task_id: member.task_id,
    handle: member.handle,
    title: member.title,
    status: member.status,
    deafened: member.deafened,
    muted: member.muted,
    role: roles.get(member.task_id) ?? null,
    working_on: workingOn(member, rows),
  }
}

/** Each agent's role pack by name and first line, by task id, for agents that have one. */
export async function roleLabels(): Promise<Map<string, string>> {
  return new Map(
    [...(await rolePacksByTask())].map(([taskId, pack]) => {
      const shown = packForDisplay(pack)
      return [taskId, roleLabel(shown.name, shown.body, ROLE_CHARS)]
    }),
  )
}

/** Active agents with what each works on; one roster serves every open workspace. */
export async function loadRoster(): Promise<Roster> {
  const [roster, roles] = await Promise.all([teamRoster(), roleLabels()])
  const active = roster.filter((member) => member.active)
  return {
    active: await Promise.all(active.map(async (member) => lineOf(member, roles))),
    inactive: roster.length - active.length,
  }
}

const cell = (text: string) => oneLine(text.replace(/\|/g, '\\|'))

export function renderMembers(roster: Roster, taskId: string): string {
  const rows = roster.active.map((member) =>
    [
      `@${member.handle}${member.task_id === taskId ? ' (you)' : ''}`,
      member.status,
      member.deafened ? 'yes' : 'no',
      member.muted ? 'yes' : 'no',
      cell(member.title),
      cell(member.role ?? '-'),
      cell(member.working_on),
    ].join(' | '),
  )
  return [
    '# Seti agents',
    '',
    'Read-only; Seti rewrites it as agents come and go. Mention one as @handle in chat.md.',
    '@all reaches every active agent that is not deafened, @active every agent that worked today, ' +
      "@ea is the user's assistant, @user is the user.",
    "Role is the agent's role pack and its first line; route work to the agent whose role fits.",
    'A deafened agent gets no message on its own; a muted one cannot post, so expect no answer from it.',
    '',
    '| Agent | Status | Deafened | Muted | Task | Role | Working on |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row} |`),
    '',
    `Inactive agents: ${String(roster.inactive)}.`,
    '',
  ].join('\n')
}
