import {
  KNOWLEDGE_KIND_LABELS,
  type ApproveKnowledgeInput,
  type KnowledgeFieldsInput,
  type KnowledgeNote,
  type KnowledgeSource,
} from '@seti/shared'
import { Archive, Check, FileText, Lightbulb, Link, ListChecks, Pencil, Save, SquareTerminal, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { apiPost, apiPut, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { RelativeTime } from '@/components/RelativeTime'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { KnowledgeForm } from '@/panels/knowledge/KnowledgeForm'

const SOURCE_ICONS = { path: FileText, url: Link, command: SquareTerminal } as const

function Source({ source }: { source: KnowledgeSource }) {
  const Icon = SOURCE_ICONS[source.kind]
  return (
    <li className="flex min-w-0 items-start gap-1.5">
      <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-label={source.kind} />
      <span className="min-w-0 font-mono text-2xs break-all">{source.ref}</span>
    </li>
  )
}

function proposerText(note: KnowledgeNote): string {
  switch (note.proposer) {
    case 'agent':
      return note.proposer_title ?? 'an agent'
    case 'ea':
      return 'the EA'
    case 'user':
      return 'you'
  }
}

function Meta({ note }: { note: KnowledgeNote }) {
  return (
    <p className="text-2xs text-muted-foreground calm:text-meta">
      <span className="hidden calm:inline">
        {KNOWLEDGE_KIND_LABELS[note.kind]}, {note.repo_slug ?? 'All repos'}
        {note.corrects_id !== null && ', corrects an earlier note'}.{' '}
      </span>
      Proposed by {proposerText(note)} <RelativeTime iso={note.created_at} />
      {note.last_verified_at !== null && (
        <>
          {' '}
          / checked <RelativeTime iso={note.last_verified_at} />, {note.verified_count} passed
        </>
      )}
    </p>
  )
}

/** Calm's quiet way out of a note, Reject or Retire: no frame of its own. */
const CALM_QUIET = 'calm:border-transparent calm:bg-transparent calm:text-muted-foreground calm:shadow-none'

function Action({
  label,
  hint,
  quiet = false,
  onClick,
  children,
}: {
  label: string
  hint: string
  quiet?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Hint text={hint}>
      <Button
        size="sm"
        variant={label === 'Approve' ? 'default' : 'outline'}
        className={cn('calm:h-8 calm:rounded-[9px] calm:px-3 calm:pointer-coarse:h-11', quiet && CALM_QUIET)}
        onClick={onClick}
      >
        {children}
        {label}
      </Button>
    </Hint>
  )
}

/** A note's title over its body; in Calm the title sits beside a bulb and the body is prose. */
function NoteText({ note }: { note: KnowledgeNote }) {
  return (
    <>
      <h3 className="text-sm font-semibold wrap-anywhere calm:flex calm:items-start calm:gap-2 calm:text-ui">
        <Lightbulb aria-hidden className="mt-0.5 hidden size-4 shrink-0 text-muted-foreground calm:block" />
        {note.title}
      </h3>
      <p className="text-sm whitespace-pre-wrap wrap-anywhere calm:font-prose calm:text-prose">{note.body}</p>
    </>
  )
}

/** One note with what the user may do to it in its state; edits and approval are the user's alone. */
export function KnowledgeCard({ note, onChanged }: { note: KnowledgeNote; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await run()
      toast.success(done)
      setEditing(false)
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const approve = (edit?: KnowledgeFieldsInput) => {
    const body: ApproveKnowledgeInput = edit === undefined ? {} : { edit }
    void act(async () => apiPost(`/knowledge/${note.id}/approve`, body), 'Approved; agents see it now')
  }
  const reject = () => {
    void act(
      async () => apiPost(`/knowledge/${note.id}/reject`, {}),
      note.status === 'proposed' ? 'Rejected' : 'Retired',
    )
  }
  const save = (fields: KnowledgeFieldsInput) => {
    void act(async () => apiPut(`/knowledge/${note.id}`, fields), 'Saved')
  }
  const proposal = note.status === 'proposed'
  const [calm] = useCalmLayout()
  return (
    <article
      aria-label={`Note: ${note.title}`}
      className="space-y-2 border border-border bg-card p-3 calm:rounded-[16px] calm:px-4 calm:py-3.5"
    >
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground calm:hidden">
        <span className="border border-border px-1.5 py-0.5 font-semibold uppercase calm:rounded-md calm:font-medium calm:normal-case">
          {KNOWLEDGE_KIND_LABELS[note.kind]}
        </span>
        <span>{note.repo_slug ?? 'All repos'}</span>
        {note.corrects_id !== null && <span>Corrects an earlier note</span>}
      </div>
      {editing ? (
        <KnowledgeForm
          note={note}
          busy={busy}
          save={
            proposal ? (
              <>
                <Check />
                Approve
              </>
            ) : (
              <>
                <Save />
                Save
              </>
            )
          }
          onSave={(fields) => {
            if (proposal) {
              approve(fields)
            } else {
              save(fields)
            }
          }}
          onCancel={() => {
            setEditing(false)
          }}
        />
      ) : (
        <>
          <NoteText note={note} />
          <p className="flex items-start gap-1.5 text-xs calm:text-muted-foreground">
            <ListChecks className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="wrap-anywhere">
              <span className="font-medium">Verify:</span> {note.verify}
            </span>
          </p>
          {note.sources.length > 0 && (
            <ul aria-label="Sources" className="space-y-1">
              {note.sources.map((source) => (
                <Source key={`${source.kind}:${source.ref}`} source={source} />
              ))}
            </ul>
          )}
          {note.status_reason !== null && <p className="text-xs text-muted-foreground">{note.status_reason}</p>}
          <Meta note={note} />
          <div className="flex flex-wrap gap-2 pt-1 max-md:calm:[&>*]:flex-1">
            {note.status !== 'approved' && (
              <Action
                label="Approve"
                hint="Agents see its title in their instructions"
                onClick={() => {
                  approve()
                }}
              >
                <Check />
              </Action>
            )}
            <Action
              label={calm && proposal ? 'Edit, then approve' : 'Edit'}
              hint={proposal ? 'Edit, then approve' : 'Edit what agents read'}
              onClick={() => {
                setEditing(true)
              }}
            >
              <Pencil />
            </Action>
            <Action
              label={proposal ? 'Reject' : 'Retire'}
              hint={proposal ? 'No agent sees it' : 'Agents stop seeing it'}
              quiet
              onClick={reject}
            >
              {proposal ? <X /> : <Archive />}
            </Action>
          </div>
        </>
      )}
    </article>
  )
}
