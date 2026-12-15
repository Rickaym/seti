/** What a prompt asks for to get a turn that ends with ASK_REPLY, a question for the user. */
export const ASK_PROMPT = 'ask me which branch'
export const ASK_REPLY = 'The fix is ready on two branches.\n\nWhich one should I push?'

/** What a prompt asks for to get a turn that ends with CHOICE_REPLY: a question and its answers. */
export const CHOICE_PROMPT = 'offer me two branches'
export const CHOICE_OPTIONS = ['main', 'release/2026-11-hotfix-for-the-login-redirect-loop'] as const
export const CHOICE_QUESTION = 'Should I push to one of these now?'
const CHOICE_REPLY = `The fix is ready.\n\n${CHOICE_QUESTION}\n\n1. ${CHOICE_OPTIONS[0]}\n2. ${CHOICE_OPTIONS[1]}`

/** What a prompt asks for to get a turn that ends in Markdown: bold, code and a link. */
export const MARKDOWN_PROMPT = 'close in markdown'
const MARKDOWN_REPLY = '**Shipped** the `notice-fix` branch, see [the PR](https://example.com/pull/7)'

/** What a prompt asks for to get a closing line too long to show whole, cut inside its bold. */
export const LONG_MARKDOWN_PROMPT = 'close in long markdown'
const LONG_MARKDOWN_REPLY = `Done: **${'a long bold closing phrase '.repeat(8).trim()}** and more`

/** What the fake agent says to a prompt that asks for nothing else. */
export function plainReply(prompt: string): string {
  if (prompt.includes(CHOICE_PROMPT)) {
    return CHOICE_REPLY
  }
  if (prompt.includes(MARKDOWN_PROMPT)) {
    return MARKDOWN_REPLY
  }
  if (prompt.includes(LONG_MARKDOWN_PROMPT)) {
    return LONG_MARKDOWN_REPLY
  }
  return prompt.includes(ASK_PROMPT) ? ASK_REPLY : 'Done.'
}

/** What a turn's result reports: the Markdown a closing-line prompt asks for, else "done". */
export const resultFor = (prompt: string): string =>
  prompt.includes(MARKDOWN_PROMPT) || prompt.includes(LONG_MARKDOWN_PROMPT) ? plainReply(prompt) : 'done'
