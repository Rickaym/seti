import type { SetiRelease, SetiUpgradeRun, UpgradeStage, UpgradeVerification } from '@seti/shared'

export const STAGE_LABELS: Readonly<Record<UpgradeStage, string>> = {
  downloading: 'Downloading',
  installing: 'Installing',
  backing_up: 'Backing up',
  restarting: 'Restarting',
  checking: 'Checking',
}

/** How the download was checked, as the result says it. */
export const VERIFICATION_LINES: Readonly<Record<UpgradeVerification, string>> = {
  attestation: 'The download was verified against its build attestation.',
  checksum:
    'Checksum only: the download matched its SHA256SUMS; the build attestation is checked only when gh is installed and signed in on the host.',
  earlier: 'An earlier attempt downloaded and verified this release.',
}

/** What an ended run says when install.sh recorded no check, which never counts as verified. */
export const VERIFICATION_NOT_RECORDED = 'How the download was verified was not recorded.'

/** What pressing Update does, as its tooltip says it. */
export const updateHint = (version: string) =>
  `Downloads Seti ${version} and restarts Seti; agents mid-turn are cut off and resume once it is back`

/** What the restart does to the agents in the middle of a turn now. */
export function turnsLine(turns: number): string {
  if (turns === 0) {
    return 'No agent is in the middle of a turn.'
  }
  const agents = turns === 1 ? '1 agent is' : `${String(turns)} agents are`
  return `${agents} in the middle of a turn. The restart cuts those turns off, and Seti resumes them once it is back.`
}

/** Every upgrade note of the releases up to the new one, with its version when there are several. */
export function upgradeNotes(release: SetiRelease): string[] {
  const notes = release.notes ?? []
  return notes.flatMap((entry) =>
    entry.upgrade_notes.map((text) => (notes.length > 1 ? `${entry.version}: ${text}` : text)),
  )
}

const restarted = (run: SetiUpgradeRun) => run.stage === 'restarting' || run.stage === 'checking'

/** How a run ended, and which release runs now. */
export function endLine(run: SetiUpgradeRun): string {
  switch (run.outcome) {
    case 'running':
      return `Updating to Seti ${run.to}`
    case 'succeeded':
      return `Seti is now ${run.to}`
    case 'lost':
      return `The update stopped without a result; Seti ${run.running ?? run.from} runs`
    case 'failed':
      if (run.running === run.to) {
        return `Seti stays on ${run.to}: it changed the database, so Seti did not go back`
      }
      return restarted(run) ? `Seti went back to ${run.from}` : `Seti stayed on ${run.from}`
  }
}

export const failedTitle = (run: SetiUpgradeRun) => `Seti did not update to ${run.to}`
