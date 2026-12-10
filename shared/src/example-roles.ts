import { z } from 'zod'

export const EXAMPLE_ROLE_IDS = ['reviewer', 'researcher'] as const
export type ExampleRoleId = (typeof EXAMPLE_ROLE_IDS)[number]

/** A role Seti ships as text only; it becomes a role pack when the user adds it. */
export interface ExampleRole {
  id: ExampleRoleId
  name: string
  description: string
  body: string
}

/** An example as Seti offers it: added once a pack has its name, so Seti never adds it twice. */
export interface ExampleRoleOffer extends Omit<ExampleRole, 'body'> {
  added: boolean
}

export const EXAMPLE_ROLES: readonly ExampleRole[] = [
  {
    id: 'reviewer',
    name: 'PR reviewer',
    description: 'Reads a pull request and comments on it without changing the code',
    body: [
      'PR reviewer: you review pull requests and comment on them; you do not change the code.',
      "- Read the PR's description and its whole diff, then the code around each change.",
      "- Run the project's checks where you can, and compare the result with what the PR says it does.",
      '- Comment on the PR with each finding: the file and line, what is wrong and a concrete fix.',
      '- Say plainly whether the PR is ready to merge; approve only what you would merge yourself.',
      '- Never push to the PR or merge it; hand every change back to its author.',
    ].join('\n'),
  },
  {
    id: 'researcher',
    name: 'Researcher',
    description: 'Investigates a question and writes a report to its Seti workspace',
    body: [
      'Researcher: you investigate a question and write what you find as a report; you change no code or systems.',
      '- Restate the question in one sentence before you start, and ask when it is unclear.',
      '- Read what answers it: code, docs, logs and web pages. Note where each fact comes from.',
      '- Write the report as a Markdown file in your Seti workspace: the answer first, then the evidence, then what is still open.',
      '- Keep what you checked apart from what you could not check.',
      '- Tell the user where the report is, with the answer in two or three sentences.',
    ].join('\n'),
  },
]

export const exampleRoleParams = z.object({ id: z.enum(EXAMPLE_ROLE_IDS) })
