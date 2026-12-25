import { noOfferReason, PROOF_FEATURE_NAMES, type ModelStanding, type StoredRuntime } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useModelProof } from '@/hooks/useModelProof'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { SettingRow } from './layout'

const list = new Intl.ListFormat('en', { type: 'conjunction' })

/** "gpt-6.2-sol failed Seti's checks, so new agents do not get it." */
function failedLine(failed: readonly ModelStanding[]): string {
  const them = failed.length === 1 ? 'it' : 'them'
  return `${list.format(failed.map((each) => each.model))} failed Seti's checks, so new agents do not get ${them}.`
}

/** The checks each failed model failed, folded until the user opens them. */
function Details({ failed }: { failed: readonly ModelStanding[] }) {
  return (
    <Collapsible className="group/proof">
      <CollapsibleTrigger className="focus-ring mt-1 inline-flex min-h-7 items-center gap-1 text-meta text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
        <ChevronRight className={cn('size-3.5 group-data-[state=open]/proof:rotate-90', CHEVRON_TURN)} aria-hidden />
        Details
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-1 space-y-0.5">
          {failed.map((each) => (
            <li key={each.model} data-testid={`proof-${each.model}`}>
              <span className="font-mono break-all">{each.model}</span>: failed{' '}
              {list.format(each.failed.map((feature) => PROOF_FEATURE_NAMES[feature]))}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * Says so on a runtime when a model failed Seti's checks, or when none passed; nothing while
 * every model it knows passed or never ran (docs/model-proof.md). The failed checks wait behind
 * Details.
 */
export function ProofNote({ runtime }: { runtime: StoredRuntime }) {
  const standings = useModelProof(runtime)
  const failed = standings.filter((each) => !each.proven && each.failed.length > 0)
  const none = standings.length > 0 && !standings.some((each) => each.proven)
  if (!none && failed.length === 0) {
    return null
  }
  return (
    <SettingRow
      label={none ? 'Models' : 'Not offered'}
      stack
      description={
        <>
          <span data-testid={none ? 'no-proven-model' : 'proof-note'}>
            {none ? noOfferReason(runtime, standings) : failedLine(failed)}
          </span>
          {failed.length > 0 && <Details failed={failed} />}
        </>
      }
    >
      {null}
    </SettingRow>
  )
}
