import { errorText } from '@/api'
import { useSingleFlight } from '@/hooks/useSingleFlight'
import { toast } from '@/lib/toast'

/**
 * Runs one request at a time with a busy flag and a dismissable error toast; true when it went
 * through, false when it failed or another request was still running.
 */
export function useBusy() {
  const [busy, flight] = useSingleFlight()
  const run = async (work: () => Promise<unknown>): Promise<boolean> =>
    (await flight(async () => {
      try {
        await work()
        return true
      } catch (e) {
        toast.error(errorText(e))
        return false
      }
    })) === true
  return { busy, run }
}
