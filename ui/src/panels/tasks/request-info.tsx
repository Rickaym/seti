import { routineReason, UNRECOGNISED_NOTE, type PermissionRequest } from '@seti/shared'
import { RuleChip, type InfoLine } from '@/components/requests/CardInfo'
import { saysUnrecognised } from '@/lib/plain-message'
import { useCountdownLine } from '@/panels/tasks/use-countdown'

export const REPEAT_ALWAYS = "Always stops asking about this exact call while the agent's process runs"

/** Whether the card shows its reason line: one that is neither routine nor the agent's words. */
export const reasonShown = (request: PermissionRequest): boolean =>
  request.reason !== null && request.reason !== request.description && !routineReason(request)

const line = (key: string, shown: boolean, text: InfoLine['text']): InfoLine | null => (shown ? { key, text } : null)

/** The routine lines of a permission card: why Seti asks, what Always adds, when it times out. */
export function usePermissionInfo(request: PermissionRequest): InfoLine[] {
  const countdown = useCountdownLine(request)
  const { reason, suggestions, narrow } = request
  const lines = [
    line('reason', reason !== request.description && routineReason(request), reason),
    line('unrecognised', saysUnrecognised(request.plain), UNRECOGNISED_NOTE),
    line(
      'always',
      suggestions.length > 0,
      <>
        Always adds <RuleChip rule={suggestions.join(', ')} />
      </>,
    ),
    line(
      'narrow',
      narrow !== null,
      <>
        Just this always allows only <RuleChip rule={narrow ?? ''} />
      </>,
    ),
    line('repeat', request.kind === 'repeat', `${REPEAT_ALWAYS}.`),
    line('countdown', countdown !== null, countdown),
  ]
  return lines.filter((one): one is InfoLine => one !== null)
}
