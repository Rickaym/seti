import { z } from 'zod'
import { runtimeFields } from './runtimes/picks.js'

/** Ends the agent's runtime process and starts a new one at once, on `runtime` when it names one. */
export const restartSessionInput = z
  .object({
    /** Stop a running turn first; without it a running agent is refused. */
    interrupt: z.boolean().default(false),
    /** Continue on this runtime instead, with a brief of the agent's work. */
    runtime: runtimeFields.runtime,
    /** The model on that runtime; its default when absent. */
    model: runtimeFields.model,
  })
  .refine((input) => input.model === undefined || input.runtime !== undefined, {
    message: 'A model needs the runtime it runs on',
    path: ['model'],
  })
export type RestartSessionInput = z.input<typeof restartSessionInput>
export type RestartSessionRequest = z.output<typeof restartSessionInput>
