/** A small, made-up set of agent conversations and the searches that should find them. */

export interface EvalTask {
  key: string
  title: string
  /** Days before the evaluation's clock that the conversation happened. */
  age: number
  /** What the user (`> ` first) and the agent wrote, in order; `plan: ` marks a proposed plan. */
  lines: string[]
}

export interface EvalQuery {
  q: string
  /** The task that answers the query. */
  task: string
  /** Words of the sentences that answer, any of which the snippet should show. */
  sentence: string[]
  /** Shares words with its answer, or only its meaning. */
  kind: 'words' | 'meaning'
}

/** The kind of opening an agent writes before its finding, so a snippet has to pick a sentence. */
const opening = (area: string) =>
  `I read the ${area} code, its tests and the logs of the last three runs before changing anything. ` +
  'The tests for this part pass on main, and nothing else in the repository imports the files I touched. ' +
  'I kept the change small and left the public interface as it was, so callers need no update. ' +
  'The pull request has the full diff with a short description of each commit, and CI is green on it. ' +
  'Below is what I found, in the order I found it, with the change that addresses each point. '

export const EVAL_TASKS: EvalTask[] = [
  {
    key: 'redaction',
    title: 'Transcript redaction',
    age: 40,
    lines: [
      '> Strip phone numbers and emails from stored transcripts before they reach the database.',
      'I looked at three libraries; none handles our transcript format, so I will write the pass myself.',
      `${opening(
        'transcript writer',
      )}We decided to mask phone numbers and email addresses with one regex pass before transcripts are stored. ` +
        `The domain of each email stays, so support can still route tickets. The pass runs in the writer, not in a job.`,
    ],
  },
  {
    key: 'billing',
    title: 'Billing invoices',
    age: 2,
    lines: [
      '> The invoice PDF shows the VAT line twice for some customers.',
      `${opening(
        'invoice',
      )}The invoice template looped over tax ids, so a customer with two tax ids got the VAT line twice. ` +
        `Each tax id now gets one line, and the total is computed once.`,
      'Stripe retries a webhook for three days when we answer slowly. ' +
        'The handler is now idempotent: it keys on the event id and ignores an event it has seen.',
    ],
  },
  {
    key: 'deploy',
    title: 'Staging deploy',
    age: 1,
    lines: [
      '> Staging is down after the deploy, have a look.',
      `${opening('deploy')}The staging deploy failed because the migration timed out on the large events table. ` +
        `I split the backfill into batches of 10,000 rows, and it finishes in four minutes.`,
      'Deploys now run migrations before the new pods start, so a failed migration keeps the old version serving.',
    ],
  },
  {
    key: 'login',
    title: 'Login rate limits',
    age: 20,
    lines: [
      '> Someone is hammering the sign-in form with passwords from a leak.',
      `${opening('sign-in')}Sign-in now allows five tries per minute from one IP address. ` +
        `After ten failures the account is locked for fifteen minutes and its owner gets an email.`,
    ],
  },
  {
    key: 'push',
    title: 'Mobile push notifications',
    age: 10,
    lines: [
      '> Android users say alerts do not show up when the app is closed.',
      `${opening(
        'notification',
      )}Firebase delivers to a stopped app only with high priority messages, so the sender now marks alerts high. ` +
        `On iOS the apns-push-type header must be alert, or the system drops the message silently.`,
    ],
  },
  {
    key: 'slow-search',
    title: 'Dashboard performance',
    age: 5,
    lines: [
      '> The dashboard takes forever to find a customer by name.',
      `${opening('dashboard')}The lookup scanned every message on each keystroke and took eight seconds. ` +
        `A GIN index on the tsvector column brings it to 40 milliseconds.`,
    ],
  },
  {
    key: 'dark',
    title: 'Theme tokens',
    age: 30,
    lines: [
      '> The chart legend is unreadable at night.',
      'Colours now come from theme tokens. The legend used a fixed grey; with the muted foreground token ' +
        'it has enough contrast in the dark theme as well as the light one.',
    ],
  },
  {
    key: 'backups',
    title: 'Database backups',
    age: 50,
    lines: [
      '> How do we get the data back if the server dies?',
      'pg_dump runs nightly at 03:00 UTC and keeps fourteen days of dumps in object storage. ' +
        'I restored the latest dump on a scratch server; it took twelve minutes.',
    ],
  },
  {
    key: 'onboarding',
    title: 'Onboarding emails',
    age: 3,
    lines: [
      '> New sign-ups do not know what to do after they verify.',
      'The first message goes out once the address is verified and links to the setup guide. ' +
        'A second one on day three explains how to invite teammates, and it is skipped for anyone who already did.',
    ],
  },
  {
    key: 'flaky',
    title: 'Checkout spec',
    age: 0.5,
    lines: [
      '> The checkout spec fails every few runs.',
      'The spec clicked Pay before the button was enabled, so it failed when the page was slow to load. ' +
        'It now waits for the enabled state. CI runs with zero retries, because retries hide intermittent failures.',
    ],
  },
  {
    key: 'tokens',
    title: 'Summariser spend',
    age: 15,
    lines: [
      '> Why did the model bill double last week?',
      `${opening('summariser')}The summariser read whole transcripts again on every turn, so token spend doubled. ` +
        `Caching the system prompt and sending only new turns halves the bill.`,
    ],
  },
  {
    key: 'timezone',
    title: 'Reminder times',
    age: 8,
    lines: [
      '> Reminders went off an hour early this week.',
      `${opening(
        'reminder',
      )}Reminders were stored in local time, so they fired an hour early after the clocks changed in March. ` +
        `They are stored in UTC now and converted to the zone of the reader only when shown.`,
    ],
  },
  {
    key: 'leak',
    title: 'Worker restarts',
    age: 25,
    lines: [
      '> The queue worker keeps getting killed overnight.',
      `${opening(
        'worker',
      )}Its memory grew until the kernel killed it: every request added an event listener that was never removed. ` +
        `The listener is now registered once at start, and memory stays flat over a day.`,
    ],
  },
  {
    key: 'export',
    title: 'Reports',
    age: 12,
    lines: [
      '> Customers want their data out of the reports page.',
      'plan: Add a CSV export to the reports page. The file streams row by row, so a year of orders never sits ' +
        'in memory, and dates are written in ISO 8601 so spreadsheets read them in any locale.',
    ],
  },
  {
    key: 'chatter',
    title: 'Morning check',
    age: 0.2,
    lines: [
      '> Anything I should look at today?',
      'I checked the deploy, the tests, the emails and the search page; everything looks fine today. ' +
        'Billing and the dashboard had no new errors. Tell me if you want me to look at anything else about the app.',
    ],
  },
]

export const EVAL_QUERIES: EvalQuery[] = [
  { q: 'VAT line invoice', task: 'billing', sentence: ['VAT line twice'], kind: 'words' },
  { q: 'migration timed out', task: 'deploy', sentence: ['migration timed out'], kind: 'words' },
  { q: 'pg_dump restore', task: 'backups', sentence: ['restored the latest dump'], kind: 'words' },
  { q: 'GIN index tsvector', task: 'slow-search', sentence: ['GIN index'], kind: 'words' },
  { q: 'apns-push-type header', task: 'push', sentence: ['apns-push-type'], kind: 'words' },
  { q: 'zero retries in CI', task: 'flaky', sentence: ['zero retries'], kind: 'words' },
  { q: 'event listener never removed', task: 'leak', sentence: ['event listener'], kind: 'words' },
  { q: 'stripe webhook idempotent', task: 'billing', sentence: ['idempotent'], kind: 'words' },
  {
    q: 'about hiding personal data in transcripts',
    task: 'redaction',
    sentence: ['mask phone numbers'],
    kind: 'meaning',
  },
  { q: 'what did we decide about brute force logins', task: 'login', sentence: ['locked'], kind: 'meaning' },
  { q: 'about daylight saving', task: 'timezone', sentence: ['clocks changed'], kind: 'meaning' },
  {
    q: 'conversations about disaster recovery',
    task: 'backups',
    sentence: ['pg_dump', 'restored the latest dump'],
    kind: 'meaning',
  },
  { q: 'about the welcome sequence for new users', task: 'onboarding', sentence: ['first message'], kind: 'meaning' },
  { q: 'what did we say about LLM costs', task: 'tokens', sentence: ['token spend doubled'], kind: 'meaning' },
  { q: 'about slow search', task: 'slow-search', sentence: ['eight seconds'], kind: 'meaning' },
  { q: 'about payment provider retries', task: 'billing', sentence: ['Stripe retries'], kind: 'meaning' },
  { q: 'about workers running out of memory', task: 'leak', sentence: ['memory grew'], kind: 'meaning' },
  { q: 'about unreliable browser tests', task: 'flaky', sentence: ['clicked Pay', 'retries hide'], kind: 'meaning' },
  { q: 'about colour contrast at night', task: 'dark', sentence: ['contrast'], kind: 'meaning' },
  { q: 'CSV export streams row by row', task: 'export', sentence: ['streams row by row'], kind: 'words' },
  { q: 'what did we plan about downloading reports', task: 'export', sentence: ['CSV export'], kind: 'meaning' },
  { q: 'about alerts not reaching phones', task: 'push', sentence: ['high priority'], kind: 'meaning' },
]
