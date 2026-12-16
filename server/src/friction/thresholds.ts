/**
 * Every threshold of the friction ledger in one place: what a detector counts as friction, when a
 * signature becomes a case, and how much the ledger reads and keeps.
 */
export const FRICTION = {
  /** Days the first build of an agent's ledger reads back. */
  firstDays: 7,
  /** Days of rows kept; older days are dropped on every build. */
  keepDays: 35,
  /** The same call with the same arguments this often in one turn is a loop. */
  loopRepeats: 3,
  /** Reads and searches before a turn's first edit that make a long run. */
  searchRun: 30,
  /** An owner message of at least `restateWords` sent again within this many seconds restates it. */
  restateSeconds: 600,
  restateWords: 4,
  /** A failed call's next call of its tool fixes its arguments only within this many seconds. */
  fixSeconds: 300,
  /** A request for the same command within this many minutes of a timeout asks again. */
  askAgainMinutes: 60,
  /** A turn that ends within this many seconds of a timeout ended because of it. */
  timeoutEndSeconds: 300,
  /** A signature seen on this many days in one agent's window is a case. */
  caseDays: 2,
  /** A signature seen in this many agents within `fleetDays` is a case for each of them. */
  fleetAgents: 3,
  fleetDays: 7,
  /** Approvals of the same command words that make them a rule candidate. */
  ruleApprovals: 3,
  /** Programs never proposed as a rule, at any prefix: they delete, escalate or reach out. */
  ruleNever: ['rm', 'sudo', 'su', 'ssh', 'scp', 'curl', 'wget', 'dd', 'chmod', 'chown', 'kill', 'pkill', 'mv'],
  /** Records kept per signature and day, newest kept. */
  refsKept: 10,
  /** Command words kept as a prefix, at most. */
  prefixWords: 3,
  /** Patterns listed per agent, and for the fleet. */
  topPatterns: 8,
  fleetPatterns: 12,
  /** A read rebuilds the ledger in the background when its last build is older than this. */
  refreshMinutes: 15,
  /** A read of one agent's ledger builds it again only when its last build is this old. */
  readRefreshSeconds: 60,
  /** Transcript rows read per page while building, and the pause after each page. */
  pageRows: 100,
  pagePauseMs: 50,
} as const
