import { chatNeed, type HealthState } from '@/components/ea/useEaHealth'
import { navigate } from '@/lib/route'

/** Opens the EA's page, or Settings, EA while the EA can neither call nor chat. */
export function openEa(health: HealthState): void {
  if (chatNeed(health) === null) {
    navigate('ea')
  } else {
    navigate('settings', 'ea')
  }
}
