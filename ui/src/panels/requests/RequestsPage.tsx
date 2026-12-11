import { ArrowLeft } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { DetailHeader } from '@/components/SplitPane'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { useRequestAcks } from '@/hooks/useRequestAcks'
import { useScopedRequests } from '@/hooks/useScope'
import { goBack } from '@/lib/route'
import { AckSection } from '@/panels/requests/AckSection'
import { CalmRequestsPage } from '@/panels/requests/CalmRequestsPage'
import { RequestsView } from '@/panels/requests/RequestsView'
import { REQUESTS } from '@/panels/requests/label'

const back = () => {
  goBack('agents')
}

const noop = () => undefined

/**
 * The open workspace's pending requests in one place, then what Seti answered for the user; it
 * goes back once all are settled and nothing waits to be acknowledged.
 */
export function RequestsPage() {
  const [calm] = useCalmLayout()
  return calm ? <CalmRequestsPage /> : <ClassicRequestsPage />
}

function ClassicRequestsPage() {
  const { requests } = useScopedRequests()
  const missed = useRequestAcks().acks.length
  return (
    <div className="flex h-full min-h-0 flex-col">
      <DetailHeader>
        <div className="flex items-center gap-2">
          <Hint text="Back to where you came from">
            <Button variant="ghost" size="icon-sm" className="-ml-2 shrink-0" aria-label="Back" onClick={back}>
              <ArrowLeft />
            </Button>
          </Hint>
          <h1 className="truncate text-lg font-semibold max-md:text-base">{REQUESTS.label}</h1>
        </div>
        <div className="text-xs text-muted-foreground">
          What your agents wait on you for: questions, access, plans and tool calls, then notes to approve.
        </div>
      </DetailHeader>
      <RequestsView requests={requests} submitLabel="Submit all" onEmpty={missed === 0 ? back : noop}>
        <AckSection />
      </RequestsView>
    </div>
  )
}
