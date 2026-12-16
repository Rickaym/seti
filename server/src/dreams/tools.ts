import { dreamProposalInput, dreamReport, type DreamProposalInput, type DreamReport } from '@seti/shared'
import { describeIssues } from '../http.js'
import type { DreamTool } from '../runtimes/adapter.js'
import { redactSecrets } from '../scrub.js'
import { replaceSensitive } from '../sensitive.js'
import { DREAM_PROPOSE, DREAM_REPORT, DREAM_SERVER } from './gate.js'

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

/** The trash proposal tool: Seti checks each one again after the dream and decides. */
function proposeTool(propose: (input: DreamProposalInput) => Promise<string>): DreamTool {
  return {
    server: DREAM_SERVER,
    name: DREAM_PROPOSE,
    description:
      "Propose one item of Seti's list of unused files for the trash. Seti checks it again after the dream and moves it into the trash, where it stays restorable.",
    input: dreamProposalInput.shape,
    call: async (args) => {
      const parsed = dreamProposalInput.safeParse(args)
      return parsed.success ? propose(parsed.data) : `Not filed: ${describeIssues(parsed.error)}.`
    },
  }
}

/**
 * The tools the control room serves a dream: its report, stored redacted, the last one kept;
 * and, when the workspace tidy listed unused files, the proposal tool.
 */
export function dreamTools(
  store: (report: DreamReport) => Promise<void>,
  propose: ((input: DreamProposalInput) => Promise<string>) | null = null,
): DreamTool[] {
  return [
    ...(propose === null ? [] : [proposeTool(propose)]),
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
