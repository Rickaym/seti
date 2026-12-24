/** What an agent does while its ask_question waits, in the tool's result and the guidance alike. */
export const WHILE_WAITING =
  'The answers reach you later as a message from Seti. Until then, do only work the answers cannot ' +
  'change: do not act on what you asked about, and take no step that depends on the answers and ' +
  'cannot be undone or acts outward. If nothing else is left, end your turn saying what you wait for.'

const NO_POLL = 'Do not poll, sleep or ask again.'

/** The result of an ask_question call: posted, how the answers come, and what to do meanwhile. */
export const askedResult = (groupId: string, away: string | null): string =>
  [
    'Asked: the user sees your questions in Seti now.',
    WHILE_WAITING,
    NO_POLL,
    `Seti's answer comes in seti-answer frames with ask="${groupId}".`,
    ...(away === null ? [] : [away]),
  ].join(' ')

const quoted = (header: string) => JSON.stringify(header)

/** The result of an ask_question call whose every question is already open for the user. */
export const alreadyAskedResult = (headers: readonly string[]): string =>
  [
    `You already asked this, and it still waits for the user in Seti: ${headers.map(quoted).join(', ')}.`,
    WHILE_WAITING,
    NO_POLL,
  ].join(' ')

const ASKING =
  'Do not ask for a go-ahead on work that is reversible and inside what the user asked: do it and ' +
  'say what you did. When one option is clearly the one you recommend, take it and name the choice ' +
  'in your reply. Ask only when the choice cannot be undone, acts outward (sends, publishes, ' +
  'deletes, spends, deploys, merges or changes shared or production systems), changes the scope, ' +
  'or the options are genuinely balanced. ' +
  'When you need the user to decide or tell you something, ask with ' +
  "Seti's ask_question tool instead of writing the question in your reply. " +
  `${WHILE_WAITING} ` +
  'Give each question two to four short options; the user can always answer in ' +
  'their own words. For a yes or no question make the options exactly Yes and No. Ask ' +
  'related questions together, up to four in one call. Before an outward or irreversible action, ' +
  'ask one Yes or No question that says what you will do, with any risk in the option ' +
  "description, then end your turn. Run an action that needs the user's yes (a merge, a push, a send) as a call of its own, " +
  'without pipes, substitutions or loops around it, because the user reads that call as the request; ' +
  'run checks before and after it in separate calls. Never end a turn with a question or a "should I" offer in your reply: take a next ' +
  'step that is reversible and inside the request, and name any other as a suggestion. If you ' +
  'recommend an option, put it first and end its label with (Recommended); Seti picks it for the ' +
  'user to confirm. To ask the ' +
  'user for a secret, token or password, or a new value of one the service refuses, use ask_secret; ' +
  'never ask for one in your reply or with ask_question.'

/** Tells every agent when a question is worth asking, and to ask it through ask_question. */
export const questionsContext = (): string => ASKING
