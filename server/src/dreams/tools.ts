import { dreamReport, type DreamReport } from '@seti/shared'
import { describeIssues } from '../http.js'
import type { DreamTool } from '../runtimes/adapter.js'
import { redactSecrets } from '../scrub.js'
import { replaceSensitive } from '../sensitive.js'
import { DREAM_REPORT, DREAM_SERVER } from './gate.js'

/** A report line with secrets, contacts and credential paths out, as memory keeps them out. */
const clean = (text: string) => replaceSensitive(redactSecrets(text))

const redacted = (report: DreamReport): DreamReport => ({
  summary: clean(report.summary),
  tidied: report.tidied.map(clean),
  remembered: report.remembered.map(clean),
  found: report.found.map(clean),
  nothing_to_do: report.nothing_to_do,
  ...(report.config === undefined
    ? {}
    : { config: report.config.map((decision) => ({ ...decision, reason: clean(decision.reason) })) }),
})

/** The tool the control room serves a dream: its report, stored redacted, the last one kept. */
export function dreamTools(store: (report: DreamReport) => Promise<void>): DreamTool[] {
  return [
    {
      server: DREAM_SERVER,
      name: DREAM_REPORT,
      description: 'Report what this dream did, once at the end; a second call replaces the first.',
      input: dreamReport.shape,
      call: async (args) => {
        const parsed = dreamReport.safeParse(args)
        if (!parsed.success) {
          return `Not stored: ${describeIssues(parsed.error)}. Fix it and call again.`
        }
        await store(redacted(parsed.data))
        return 'Stored. Stop now unless something is left half done.'
      },
    },
  ]
}
