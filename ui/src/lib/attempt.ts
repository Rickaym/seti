import { errorText } from '@/api'
import { toast } from '@/lib/toast'

/** Runs one action and says what it did, if given; a failure stays until dismissed. */
export async function attempt(action: () => Promise<unknown>, done?: string): Promise<void> {
  try {
    await action()
    if (done !== undefined) {
      toast.success(done)
    }
  } catch (e) {
    toast.error(errorText(e))
  }
}
