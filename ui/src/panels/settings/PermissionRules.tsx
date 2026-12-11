import {
  addPermissionRuleInput,
  PERMISSION_BEHAVIORS,
  type InheritedRule,
  type PermissionBehavior,
  type PermissionRule,
  type ReviewCoverage,
  type ReviewGap,
  type UndoPermissionRulesInput,
} from '@seti/shared'
import { Plus, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { apiDelete, apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { InfoTip } from '@/components/InfoTip'
import { OptionSelect } from '@/components/OptionSelect'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { toastUndo } from '@/lib/undo'
import { cn } from '@/lib/utils'
import { BEHAVIOR_TITLE } from '@/lib/words'
import { ReviewChecklist } from './ReviewChecklist'
import { ReviewGaps } from './ReviewGaps'
import { RulePreview } from './RulePreview'
import { hasSiblings, loadCoverage } from './review-coverage'
import { readDraft } from './rule-draft'
import { useRuleEffects } from './use-rule-effects'

const BEHAVIOR_MARK: Record<PermissionBehavior, string> = {
  allow: 'bg-success calm:bg-foreground',
  ask: 'bg-warning calm:bg-muted-foreground',
  deny: 'bg-muted-foreground',
  review: 'bg-primary calm:bg-muted-foreground',
}

const PLACEHOLDER: Record<PermissionBehavior, string> = {
  allow: 'Bash(pnpm test:*)',
  ask: 'Bash(git push:*)',
  deny: 'Bash(rm:*)',
  review: 'mcp__slack__send_message',
}

const REVIEW_TIP =
  'Review holds each call of an MCP tool or server for you to check and edit before it runs, in Bypass too.'

const PUSH_TIP =
  "Agents ask before they push, fork, open a pull request, or comment on, review, merge or change a pull request, issue or release outside your organisations. PushTo(owner), such as PushTo(acme), lets them do it on that owner's repositories without asking. GitHub(kind), such as GitHub(comment) or GitHub(pr: acme/*), covers that kind of GitHub write from an agent or any process it starts: comment, pr, review, issue, label, rerun, workflow, release, push, write or merge. GitHub(*) covers them all except merges and destructive changes, which a rule must name."

const TIPS: Partial<Record<PermissionBehavior, { label: string; text: string }>> = {
  allow: { label: 'About GitHub rules', text: PUSH_TIP },
  review: { label: 'About review rules', text: REVIEW_TIP },
}

/** One rule in a list: what it does, the rule, a note such as its file, and a way to remove it. */
export interface RuleEntry {
  key: string
  behavior: PermissionBehavior
  rule: string
  note?: string
  onRemove?: () => void
}

/** A rule on one line; a long one, such as a shell command, unfolds on a press. */
function RuleRow({ entry }: { entry: RuleEntry }) {
  const [open, setOpen] = useState(false)
  const { behavior, rule, note, onRemove } = entry
  return (
    <li className="flex min-h-7 items-center gap-2 border-b border-border px-3 last:border-b-0 pointer-coarse:min-h-11">
      <Hint text={open ? undefined : rule}>
        <button
          type="button"
          aria-expanded={open}
          className="focus-ring min-w-0 flex-1 py-1 text-left"
          onClick={() => {
            setOpen(!open)
          }}
        >
          <code className={cn('block font-mono text-2xs', open ? 'break-all whitespace-pre-wrap' : 'truncate')}>
            {rule}
          </code>
        </button>
      </Hint>
      {note !== undefined && (
        <Hint text={note}>
          <span className="max-w-[40%] shrink-0 truncate text-2xs text-muted-foreground">{note}</span>
        </Hint>
      )}
      {onRemove !== undefined && (
        <Hint text="Remove">
          <Button
            size="icon-xs"
            variant="ghost"

            aria-label={`Remove ${behavior} rule ${rule}`}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        </Hint>
      )}
    </li>
  )
}

/** Rules grouped as allow, ask, deny and review, each group under a header with its count. */
export function RuleGroups({ entries, label }: { entries: readonly RuleEntry[]; label: string }) {
  return (
    <div aria-label={label} role="group">
      {PERMISSION_BEHAVIORS.map((behavior) => {
        const group = entries.filter((entry) => entry.behavior === behavior)
        if (group.length === 0) {
          return null
        }
        const title = BEHAVIOR_TITLE[behavior]
        return (
          <section key={behavior} aria-label={title} className="border-b border-border last:border-b-0">
            <h4 className="flex h-6 items-center gap-1.5 border-b border-border bg-muted/40 px-3 text-2xs font-semibold text-muted-foreground">
              <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', BEHAVIOR_MARK[behavior])} />
              {title}
              <span className="font-normal tabular-nums">{group.length}</span>
            </h4>
            <ul aria-label={`${title} rules`}>
              {group.map((entry) => (
                <RuleRow key={entry.key} entry={entry} />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/** The notice after a batch, whose Undo removes the rules it made and puts back changed modes. */
function offerUndo(path: string, behavior: PermissionBehavior, undo: UndoPermissionRulesInput, onChange: () => void) {
  const count = undo.remove.length
  toastUndo(`Added ${String(count)} ${behavior} ${count === 1 ? 'rule' : 'rules'}`, async () => {
    await apiPost(`${path}/undo`, undo)
    onChange()
  })
}

/** The rules the user added for one scope, each removable, and a form to add one. */
export function RuleEditor({
  rules,
  path,
  empty,
  gaps,
  onChange,
}: {
  rules: readonly PermissionRule[]
  /** Servers the scope's review rules cover in part. */
  gaps: readonly ReviewGap[]
  /** Where the scope's rules live, such as /permissions/rules. */
  path: string
  empty: string
  onChange: () => void
}) {
  const [behavior, setBehavior] = useState<PermissionBehavior>('allow')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [checklist, setChecklist] = useState<ReviewCoverage | null>(null)
  const [unlisted, setUnlisted] = useState('')
  const ruleId = useId()
  const behaviorId = useId()
  const tip = TIPS[behavior]
  const draft = readDraft(text, behavior, rules)
  const effects = useRuleEffects(
    draft.items.flatMap(({ listed, outcome }) => (outcome.kind === 'invalid' ? [] : [listed.rule])),
    behavior === 'allow' && draft.listed,
  )
  const canAdd = !busy && text.trim() !== '' && !(draft.listed && draft.blocked)

  const addAll = async () => {
    setBusy(true)
    try {
      const made = await apiPost<PermissionRule[]>(`${path}/batch`, { behavior, rules: draft.sending })
      setText('')
      onChange()
      offerUndo(path, behavior, { remove: made.map((rule) => rule.id), restore: draft.restore }, onChange)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const add = async () => {
    if (draft.listed) {
      await addAll()
      return
    }
    const parsed = addPermissionRuleInput.safeParse({ behavior, rule: text })
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Check the rule')
      return
    }
    setBusy(true)
    setUnlisted('')
    try {
      const coverage = behavior === 'review' ? await loadCoverage(path, parsed.data.rule) : null
      if (coverage !== null && hasSiblings(coverage)) {
        setChecklist(coverage)
        return
      }
      await apiPost(path, parsed.data)
      if (coverage !== null && !coverage.known) {
        setUnlisted(`Added. ${coverage.label} is not connected, so Seti cannot list its other tools.`)
      }
      setText('')
      onChange()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const choose = async (gap: ReviewGap) => {
    try {
      setChecklist(await loadCoverage(path, gap.server))
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  const remove = async (rule: PermissionRule) => {
    try {
      await apiDelete(`${path}/${String(rule.id)}`)
      onChange()
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  return (
    <>
      {rules.length === 0 ? (
        <p className="border-b border-border px-3 py-3 text-muted-foreground">{empty}</p>
      ) : (
        <div className="border-b border-border">
          <RuleGroups
            label="Rules"
            entries={rules.map((rule) => ({
              key: String(rule.id),
              behavior: rule.behavior,
              rule: rule.rule,
              onRemove: () => void remove(rule),
            }))}
          />
        </div>
      )}
      {gaps.length > 0 && <ReviewGaps gaps={gaps} onChoose={(gap) => void choose(gap)} />}
      <form
        className="flex flex-wrap items-center gap-2 px-3 py-2.5"
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <label htmlFor={behaviorId} className="sr-only">
          Rule action
        </label>
        <OptionSelect
          id={behaviorId}
          size="sm"
          value={behavior}
          choices={PERMISSION_BEHAVIORS.map((value) => ({ value, label: BEHAVIOR_TITLE[value] }))}
          onChange={(value) => {
            setBehavior(PERMISSION_BEHAVIORS.find((each) => each === value) ?? 'allow')
          }}
        />
        <label htmlFor={ruleId} className="sr-only">
          New rule
        </label>
        <FindableTextarea
          id={ruleId}
          boxClassName="min-w-40 flex-1 max-sm:order-last max-sm:basis-full"
          value={text}
          rows={1}
          placeholder={PLACEHOLDER[behavior]}
          title="One rule, or a list separated by spaces, commas or new lines"
          className="max-h-32 min-h-7 resize-none py-1 font-mono text-xs max-sm:max-h-20"
          onChange={(event) => {
            setText(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (canAdd) {
                event.currentTarget.form?.requestSubmit()
              }
            }
          }}
        />
        {tip !== undefined && <InfoTip label={tip.label} text={tip.text} />}
        <Button type="submit" size="sm" variant="outline" className="max-sm:ml-auto" disabled={!canAdd}>
          <Plus />
          {draft.listed && draft.sending.length > 0 ? `Add ${String(draft.sending.length)}` : 'Add'}
        </Button>
      </form>
      {draft.listed && <RulePreview draft={draft} text={text} behavior={behavior} effects={effects} onText={setText} />}
      {unlisted !== '' && (
        <p role="status" className="px-3 pb-2.5 text-2xs text-muted-foreground">
          {unlisted}
        </p>
      )}
      {checklist !== null && (
        <ReviewChecklist
          key={`${checklist.server} ${checklist.tool ?? ''}`}
          coverage={checklist}
          path={path}
          onClose={() => {
            setChecklist(null)
          }}
          onAdded={() => {
            setText('')
            onChange()
          }}
        />
      )}
    </>
  )
}

/**
 * Rules agents load from Claude Code's own settings files, shown with their file; Seti cannot
 * change them, so removing one means editing its file.
 */
export function InheritedRules({ rules }: { rules: readonly InheritedRule[] }) {
  return (
    <>
      <p className="flex items-center gap-1.5 border-b border-border px-3 py-1.5 text-2xs text-muted-foreground">
        Claude Code, read-only
        <InfoTip
          label="About Claude Code rules"
          text="Agents load these from Claude Code's own settings too. Seti cannot change them; remove one in its file."
        />
      </p>
      <RuleGroups
        label="Claude Code rules"
        entries={rules.map((rule) => ({
          key: `${rule.source} ${rule.behavior} ${rule.rule}`,
          behavior: rule.behavior,
          rule: rule.rule,
          note: `From ${rule.source}`,
        }))}
      />
    </>
  )
}
