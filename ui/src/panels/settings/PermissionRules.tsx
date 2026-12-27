import {
  addPermissionRuleInput,
  PERMISSION_BEHAVIORS,
  RULE_STALE_DAYS,
  type InheritedRule,
  type PermissionBehavior,
  type PermissionRule,
  type ReviewCoverage,
  type ReviewGap,
  type UndoPermissionRulesInput,
} from '@seti/shared'
import { Hourglass, Plus } from 'lucide-react'
import { useId, useState } from 'react'
import { apiDelete, apiPost, errorText } from '@/api'
import { InfoTip } from '@/components/InfoTip'
import { OptionSelect } from '@/components/OptionSelect'
import { ToggleButton } from '@/components/ToggleButton'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { toastUndo } from '@/lib/undo'
import { BEHAVIOR_TITLE } from '@/lib/words'
import { ReviewChecklist } from './ReviewChecklist'
import { ReviewGaps } from './ReviewGaps'
import { RuleGroups } from './RuleGroups'
import { RulePreview } from './RulePreview'
import { hasSiblings, loadCoverage } from './review-coverage'
import { readDraft } from './rule-draft'
import { ruleUsage } from './rule-usage'
import { useMissingBranches } from './use-rule-branches'
import { useRuleEffects } from './use-rule-effects'

const PLACEHOLDER: Record<PermissionBehavior, string> = {
  allow: 'Bash(pnpm test:*)',
  audit: 'GitHub(merge: acme/*)',
  ask: 'Bash(git push:*)',
  deny: 'Bash(rm:*)',
  review: 'mcp__slack__send_message',
}

const REVIEW_TIP =
  'Review holds each call of an MCP tool or server for you to check and edit before it runs, in Bypass too.'

const PUSH_TIP =
  "Agents ask before they push, fork, open a pull request, or comment on, review, merge or change a pull request, issue or release outside your organisations. PushTo(owner), such as PushTo(acme), lets them do it on that owner's repositories without asking. GitHub(kind), such as GitHub(comment) or GitHub(pr: acme/*), covers that kind of GitHub write from an agent or any process it starts: comment, pr, review, issue, label, rerun, workflow, release, push, write or merge. GitHub(*) covers them all except merges and destructive changes, which a rule must name. A merge rule may name the branch it goes into, such as GitHub(merge: acme/web@main)."

const MERGE_TIP =
  'GitHub(merge: acme/web@main) asks before a merge into that branch, whichever command or process sends it. Bash(gh pr merge:*) asks before every merge, whatever its branch.'

const AUDIT_TIP =
  'Audit runs what an Allow rule would and saves each call to look over in Audit log, To review. Ask and Deny rules still win: Bash(gh pr merge:*) in Ask asks before any GitHub rule is read. GitHub(merge: acme/web@main) names the branch a merge goes into; when GitHub does not say which, it asks.'

const TIPS: Partial<Record<PermissionBehavior, { label: string; text: string }>> = {
  allow: { label: 'About GitHub rules', text: PUSH_TIP },
  audit: { label: 'About audit rules', text: AUDIT_TIP },
  ask: { label: 'About merge rules', text: MERGE_TIP },
  review: { label: 'About review rules', text: REVIEW_TIP },
}

const STALE_HINT = `Show only rules no call matched in ${String(RULE_STALE_DAYS)} days`

/** The user's rules with how often each matched, and a toggle that shows only the stale ones. */
function StaleFilter({
  rules,
  onRemove,
}: {
  rules: readonly PermissionRule[]
  onRemove: (rule: PermissionRule) => void
}) {
  const [staleOnly, setStaleOnly] = useState(false)
  const entries = rules.map((rule) => ({
    key: String(rule.id),
    behavior: rule.behavior,
    rule: rule.rule,
    usage: ruleUsage(rule),
    onRemove: () => {
      onRemove(rule)
    },
  }))
  const stale = entries.filter((entry) => entry.usage.stale)
  const filtering = staleOnly && stale.length > 0
  return (
    <div className="border-b border-border">
      {stale.length > 0 && (
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-meta text-muted-foreground">
          <ToggleButton
            size="xs"
            className="pointer-coarse:h-11 pointer-coarse:px-3"
            pressed={filtering}
            onPressedChange={setStaleOnly}
            icon={Hourglass}
            label={`Stale ${String(stale.length)}`}
            hint={STALE_HINT}
          />
          {filtering && <span>Unused for {RULE_STALE_DAYS} days</span>}
        </div>
      )}
      <RuleGroups label="Rules" entries={filtering ? stale : entries} />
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
  const branches = useMissingBranches(draft.items.map(({ listed }) => listed.rule))
  const canAdd = !busy && text.trim() !== '' && !(draft.listed && draft.blocked)

  const addAll = async () => {
    setBusy(true)
    try {
      const made = await apiPost<PermissionRule[]>(`${path}/batch`, { behavior, rules: draft.sending })
      setText('')
      onChange()
      branches.keep(made.map((rule) => rule.rule))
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
      branches.keep([parsed.data.rule])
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
        <StaleFilter rules={rules} onRemove={(rule) => void remove(rule)} />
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
        <p role="status" className="px-3 pb-2.5 text-meta text-muted-foreground">
          {unlisted}
        </p>
      )}
      {branches.warnings.map((warning) => (
        <p key={warning} role="status" className="px-3 pb-2.5 text-meta wrap-anywhere text-warning-text">
          {warning}
        </p>
      ))}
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
      <p className="flex items-center gap-1.5 border-b border-border px-3 py-1.5 text-meta text-muted-foreground">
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
