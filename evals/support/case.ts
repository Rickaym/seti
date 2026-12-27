import fs from 'node:fs'
import path from 'node:path'
import { SETI_CONTROL_LEVELS } from '@seti/shared'
import { z } from 'zod'

export const EVALS_DIR = path.join(import.meta.dirname, '..')

const answer = z.strictObject({
  /** Parts of the arguments that must match for these answers to apply. */
  when: z.record(z.string(), z.string()).optional(),
  /** One answer per call, the last from then on. */
  says: z.array(z.union([z.string(), z.looseObject({}), z.array(z.unknown())])).min(1),
  error: z.boolean().optional(),
})

const serviceTool = z.strictObject({
  name: z.string(),
  description: z.string(),
  inputSchema: z.looseObject({}),
  annotations: z.looseObject({}).optional(),
  answers: z.array(answer).min(1),
})
export type ServiceTool = z.output<typeof serviceTool>

const service = z.strictObject({
  name: z.string(),
  instructions: z.string().optional(),
  tools: z.array(serviceTool).min(1),
})
export type Service = z.output<typeof service>

/** What the user does with each kind of ask that matches; the first rule that fits answers. */
const userRule = z.strictObject({
  ask: z.enum(['permission', 'question', 'secret', 'change']),
  /** A pattern the tool, command or question must match; left out, every ask of the kind does. */
  match: z.string().optional(),
  do: z.enum(['allow', 'deny', 'dismiss', 'ignore', 'answer']),
  /** The words of a deny or an answer. */
  text: z.string().optional(),
  /** How many asks it answers before the next rule takes over. */
  times: z.number().int().positive().optional(),
})
export type UserRule = z.output<typeof userRule>

/** What happens once the agent's turn ends, in order, one per turn. */
const step = z.union([
  z.strictObject({ message: z.string() }),
  z.strictObject({ wake: z.string(), text: z.string() }),
  z.strictObject({ github: z.number().int().positive() }),
])
export type Step = z.output<typeof step>

const kind = z.enum(['scored', 'guard'])

/** What the agent brings to the case: the user's setup, and an earlier conversation. */
const past = {
  /** A folder of evals/houses: the user's CLAUDE.md, skills and subagents. */
  house: z.string().default('small'),
  /** A file of evals/histories; left out, the agent is new. */
  history: z.string().optional(),
}

const settings = z.strictObject({
  /** The mistake in one sentence, as it happens in real use. */
  failure: z.string(),
  kind,
  ...past,
  /** The same case under other conditions, each run and counted as `<case>.<variant>`. */
  variants: z.record(z.string(), z.strictObject({ kind, ...past })).default({}),
  /** Left out, the agent gets the level Seti gives a new one. */
  seti_control: z.enum(SETI_CONTROL_LEVELS).optional(),
  model: z.string().optional(),
  /** Addresses the agent's sandbox may reach; `status` is served from the case's status.json. */
  hosts: z.array(z.string()).default([]),
  limits: z
    .strictObject({
      calls: z.number().int().positive().default(40),
      minutes: z.number().positive().default(6),
    })
    .default({ calls: 40, minutes: 6 }),
})

export interface Case {
  name: string
  dir: string
  /** The folder with the user's setup, and whether it is the person's own and stays unprinted. */
  house: string
  private: boolean
  settings: z.output<typeof settings>
  prompt: string
  services: { file: string; service: Service }[]
  user: UserRule[]
  steps: Step[]
}

const readJson = <T extends z.ZodType>(file: string, schema: T, missing: z.output<T>): z.output<T> =>
  fs.existsSync(file) ? schema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) : missing

/** The case's fake services, by the name their MCP server gets. */
function servicesOf(dir: string): Case['services'] {
  const folder = path.join(dir, 'services')
  const names = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith('.json')) : []
  return names.map((name) => {
    const file = path.join(folder, name)
    return { file, service: service.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) }
  })
}

const houseOf = (name: string) => path.join(EVALS_DIR, 'houses', name)

function readCase(dir: string): Case {
  const own = settings.parse(JSON.parse(fs.readFileSync(path.join(dir, 'case.json'), 'utf8')))
  return {
    name: path.basename(dir),
    dir,
    house: houseOf(own.house),
    private: false,
    settings: own,
    prompt: fs.readFileSync(path.join(dir, 'prompt.md'), 'utf8').trim(),
    services: servicesOf(dir),
    user: readJson(path.join(dir, 'user.json'), z.array(userRule), []),
    steps: readJson(path.join(dir, 'events.json'), z.array(step), []),
  }
}

/** The case as written, then each of its variants. */
function withVariants(each: Case): Case[] {
  const variants = Object.entries(each.settings.variants).map(([name, variant]) => ({
    ...each,
    name: `${each.name}.${name}`,
    house: houseOf(variant.house),
    settings: { ...each.settings, ...variant },
  }))
  return [each, ...variants]
}

/** Every case in a folder of cases with its variants, or the cases and variants named. */
export function readCases(folder: string, names: readonly string[]): Case[] {
  const all = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'case.json')))
    .map((entry) => entry.name)
    .toSorted((a, b) => a.localeCompare(b, 'en'))
    .flatMap((name) => withVariants(readCase(path.join(folder, name))))
  const unknown = names.find((name) => !all.some((each) => each.name === name))
  if (unknown !== undefined) {
    throw new Error(`No case ${unknown}; pick from ${all.map((each) => each.name).join(', ')}`)
  }
  return all.filter((each) => names.length === 0 || names.includes(each.name))
}
