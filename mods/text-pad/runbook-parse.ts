import { cleanCommand, tagsOf, type RunbookDraft } from './runbook-entries.js'

/** Programs a pad line may start with to count as a command. */
const PROGRAMS = new Set(
  (
    'oc kubectl helm kustomize k9s kubectx kubens argocd istioctl crictl ssh scp rsync sftp curl wget git gh ' +
    'docker podman nerdctl aws az gcloud terraform vault ansible ansible-playbook psql mysql redis-cli mongosh ' +
    'sudo export cd ls cat less tail head grep rg find watch jq yq base64 openssl make npm npx pnpm yarn node ' +
    'python python3 uv pip go cargo systemctl journalctl kill ps top df du free ping dig nslookup nc echo ' +
    'printf for while source env tar unzip chmod chown mkdir rm cp mv tmux'
  ).split(' '),
)

const BULLET = /^(?:[-*+]\s+|\d+[.)]\s+|\$\s+|>\s+)/
const WRAPPED = /^`([^`]+)`$/
const COMMENT = /^(?:#+|\/\/)\s*/
const TAGS_LINE = /^#\s*tags:(.*)$/i

/** A pad line without its bullet, prompt or backticks. */
const bare = (line: string): string => {
  const unbulleted = line.trim().replace(BULLET, '')
  return WRAPPED.exec(unbulleted)?.[1]?.trim() ?? unbulleted
}

const looksLikeCommand = (line: string): boolean => {
  const first = line.split(/\s+/)[0] ?? ''
  return PROGRAMS.has(first) || /^\.{0,2}\/[\w.-]/.test(first) || /^[A-Z_][A-Z0-9_]*=\S/.test(first)
}

const isComment = (line: string) => COMMENT.test(line) && !line.startsWith('#!')

/** A line that names the command under it: a comment, a heading or a short note ending in a colon. */
const titleOf = (line: string): string => line.replace(COMMENT, '').replace(/:$/, '').trim()

interface Reader {
  /** Every line that is not a comment is a command, as when the user pastes a block of commands. */
  everyLine: boolean
}

/** One step of reading lines: a title waiting for its command, and tags for the same one. */
interface Pending {
  title: string
  tags: string[]
}

/** Reads commands out of text: lines that end in `\` continue, a comment line above names one. */
function readCommands(text: string, { everyLine }: Reader): RunbookDraft[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const found: RunbookDraft[] = []
  let pending: Pending = { title: '', tags: [] }
  let fenced = false
  for (let at = 0; at < lines.length; at += 1) {
    const line = bare(lines[at] ?? '')
    if (line.startsWith('```')) {
      fenced = !fenced
      continue
    }
    const tags = TAGS_LINE.exec(line)
    if (tags !== null) {
      pending = { ...pending, tags: tagsOf(tags[1]) }
      continue
    }
    if (line === '' || isComment(line) || !(everyLine || fenced || looksLikeCommand(line))) {
      pending = line === '' ? { title: '', tags: [] } : { title: titleOf(line).slice(0, 120), tags: pending.tags }
      continue
    }
    const parts = [line]
    while ((parts.at(-1) ?? '').endsWith('\\') && at + 1 < lines.length) {
      at += 1
      parts.push((lines[at] ?? '').trimEnd())
    }
    found.push({ title: pending.title, tags: pending.tags, command: cleanCommand(parts.join('\n')) })
    pending = { title: '', tags: [] }
  }
  return found
}

/** The commands in the Text pad, each named by a comment, heading or note line right above it. */
export const commandsInPad = (text: string): RunbookDraft[] => readCommands(text, { everyLine: false })

/** A pasted block as one entry per line; a line starting with `#` names the next command. */
export const commandsInLines = (text: string): RunbookDraft[] => readCommands(text, { everyLine: true })
