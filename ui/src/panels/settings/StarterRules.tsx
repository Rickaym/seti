import {
  STARTER_BEHAVIORS,
  STARTER_WORDS,
  starterLeftWords,
  type PermissionRule,
  type StarterRuleSet,
} from '@seti/shared'
import { Check, X } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { toastUndo } from '@/lib/undo'
import { RecognisedTag } from '@/panels/capabilities/RecognisedTag'
import { SettingsCard } from './layout'

const toolName = (set: StarterRuleSet, rule: string) => rule.slice(set.server.length + 2)

/** One server's starter set: each part in words with its tools, and Apply or Decline. */
function StarterSet({ set, onChange }: { set: StarterRuleSet; onChange: () => void }) {
  const [busy, setBusy] = useState(false)
  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    try {
      await run()
      onChange()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const apply = async () => {
    const { server, allow, review, ask } = set
    const made = await apiPost<PermissionRule[]>('/permissions/starter-rules', { server, allow, review, ask })
    toastUndo(`Added the starter rules for ${set.label}`, async () => {
      await apiPost('/permissions/rules/undo', { remove: made.map((rule) => rule.id), restore: [] })
      onChange()
    })
  }
  const decline = async () => {
    await apiPost('/permissions/starter-rules/decline', { server: set.server })
  }
  return (
    <li aria-label={`Starter rules for ${set.label}`} className="border-b border-border px-3 py-2.5 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{set.label}</span>
        {set.recognised_as !== null && <RecognisedTag recognised={set.recognised_as} />}
      </div>
      <dl className="mt-1.5 flex flex-col gap-1.5">
        {STARTER_BEHAVIORS.filter((behavior) => set[behavior].length > 0).map((behavior) => (
          <div key={behavior}>
            <dt className="font-semibold">
              {STARTER_WORDS[behavior].title} <span className="font-normal tabular-nums">{set[behavior].length}</span>
            </dt>
            <dd className="text-muted-foreground">
              {STARTER_WORDS[behavior].does}{' '}
              <code className="font-mono text-meta wrap-anywhere">
                {set[behavior].map((rule) => toolName(set, rule)).join(', ')}
              </code>
            </dd>
          </div>
        ))}
      </dl>
      {set.left > 0 && <p className="mt-1.5 text-muted-foreground">{starterLeftWords(set.left)}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void act(apply)}>
          <Check />
          Apply
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(decline)}>
          <X />
          Decline
        </Button>
      </div>
    </li>
  )
}

/** Rules Seti offers for messaging servers no rule names yet; only the user's Apply adds them. */
export function StarterRules({ sets, onChange }: { sets: readonly StarterRuleSet[]; onChange: () => void }) {
  return (
    <SettingsCard title="Starter rules">
      <p className="border-b border-border px-3 py-2 text-muted-foreground">
        Seti read these from each server&apos;s own tools. Nothing changes until you apply a set, and Decline stops Seti
        offering it.
      </p>
      <ul>
        {sets.map((set) => (
          <StarterSet key={set.server} set={set} onChange={onChange} />
        ))}
      </ul>
    </SettingsCard>
  )
}
