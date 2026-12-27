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

const settings = z.strictObject({
  /** The mistake in one sentence, as it happens in real use. */
  failure: z.string(),
  kind: z.enum(['scored', 'guard']),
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

function readCase(dir: string): Case {
  return {
    name: path.basename(dir),
    dir,
    settings: settings.parse(JSON.parse(fs.readFileSync(path.join(dir, 'case.json'), 'utf8'))),
    prompt: fs.readFileSync(path.join(dir, 'prompt.md'), 'utf8').trim(),
    services: servicesOf(dir),
    user: readJson(path.join(dir, 'user.json'), z.array(userRule), []),
    steps: readJson(path.join(dir, 'events.json'), z.array(step), []),
  }
}

/** Every case in a folder of cases, or the ones named. */
export function readCases(folder: string, names: readonly string[]): Case[] {
  const all = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'case.json')))
    .map((entry) => entry.name)
    .toSorted((a, b) => a.localeCompare(b, 'en'))
  const unknown = names.find((name) => !all.includes(name))
  if (unknown !== undefined) {
    throw new Error(`No case ${unknown}; pick from ${all.join(', ')}`)
  }
  return all
    .filter((name) => names.length === 0 || names.includes(name))
    .map((name) => readCase(path.join(folder, name)))
}
