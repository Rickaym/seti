import type { EaIndexStatus } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { CopyButton } from '@/components/CopyButton'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { SettingRow, SettingsCard } from '@/panels/settings/layout'
import { useMovedCard } from '@/panels/settings/use-moved-card'
import { SEARCH_CARD, embeddedShare, embeddedText, pgvectorText } from './search-status'

/** How often the card reads the index again while the first embedding run or pgvector is pending. */
const POLL_MS = 10_000

type Loaded = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ok'; index: EaIndexStatus }

const settling = (index: EaIndexStatus) =>
  (index.embeddings && index.embedded < index.documents) || (!index.vector && index.pgvector === 'installed')

function useIndexStatus(): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    apiGet<EaIndexStatus>('/ea/index').then(
      (index) => {
        if (live) {
          setLoaded({ status: 'ok', index })
          if (settling(index)) {
            timer = setTimeout(() => {
              setRound((n) => n + 1)
            }, POLL_MS)
          }
        }
      },
      (e: unknown) => {
        if (live) {
          setLoaded({ status: 'error', message: errorText(e) })
        }
      },
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [round])
  return loaded
}

function PgvectorRow({ index }: { index: EaIndexStatus }) {
  const fix = index.pgvector_fix
  return (
    <>
      <SettingRow
        label="pgvector"
        description={
          fix === null
            ? 'The database extension that finds the nearest meanings.'
            : 'Only a database superuser can create it. Run this on the host; Seti picks it up within a minute.'
        }
      >
        <span>{pgvectorText(index)}</span>
      </SettingRow>
      {fix !== null && (
        <div className="flex items-start gap-2 border-b border-border px-4.5 py-3">
          <code
            aria-label="pgvector command"
            className="min-w-0 flex-1 font-mono text-meta break-all whitespace-pre-wrap"
          >
            {fix}
          </code>
          <CopyButton text={fix} label="Copy command" />
        </div>
      )}
    </>
  )
}

function IndexRow({ index }: { index: EaIndexStatus }) {
  const running = index.embeddings && index.embedded < index.documents
  return (
    <SettingRow
      label="Index"
      stack
      description="Transcripts, subagent reports, PR descriptions and updates, embedded as they arrive."
    >
      <span>{embeddedText(index)}</span>
      {running && <Progress aria-label="Embedded" value={embeddedShare(index)} className="w-40 max-md:w-full" />}
      {index.embed_error !== null && <span className="text-destructive">Embedding fails: {index.embed_error}</span>}
    </SettingRow>
  )
}

/** Whether search matches by meaning, what it still needs, and how far the index is. */
export function SearchCard() {
  const loaded = useIndexStatus()
  useMovedCard(true)
  const meaning = loaded.status === 'ok' && loaded.index.missing.length === 0
  const badge =
    loaded.status === 'ok' ? <Badge variant="muted">{meaning ? 'By meaning' : 'By words'}</Badge> : undefined
  return (
    <SettingsCard fold id={SEARCH_CARD} title="Search" actions={badge}>
      <p className="border-b border-border px-3 py-2 text-muted-foreground">
        The palette&apos;s ? search and the EA&apos;s search match by words. With an embeddings endpoint and pgvector
        they also match by meaning, so a topic finds a conversation that never uses its words. To build the index,
        conversation text with credentials removed is sent to api.openai.com.
      </p>
      {loaded.status === 'loading' && <CardNote>Loading...</CardNote>}
      {loaded.status === 'error' && <p className="px-3 py-2 text-destructive">{loaded.message}</p>}
      {loaded.status === 'ok' && (
        <>
          <SettingRow label="Matching" description="How related messages are found.">
            <span>{meaning ? 'By meaning' : 'By words'}</span>
          </SettingRow>
          <SettingRow
            label="Endpoint"
            stack
            description="An OpenAI key in the openai-api-key credential file or OPENAI_API_KEY; restart Seti after adding it."
          >
            <span>{loaded.index.embeddings ? 'OpenAI key set' : 'Not set'}</span>
          </SettingRow>
          <PgvectorRow index={loaded.index} />
          <IndexRow index={loaded.index} />
        </>
      )}
    </SettingsCard>
  )
}
