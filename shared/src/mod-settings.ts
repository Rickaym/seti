import { z } from 'zod'
import { title } from './mod-names.js'

const description = z.string().trim().max(300)

/** One setting: Seti renders its row and validates its value; the mod never draws the form. */
export const settingField = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('string'),
    title,
    description: description.optional(),
    default: z.string().max(2000),
    maxLength: z.number().int().min(1).max(2000).default(200),
    options: z.array(z.string().max(60)).min(2).max(20).optional(),
  }),
  z.strictObject({
    type: z.literal('boolean'),
    title,
    description: description.optional(),
    default: z.boolean(),
    /** Storage keys Seti deletes the moment the user turns this off, running or not. */
    forgets: z.array(z.string().min(1).max(200)).max(10).optional(),
  }),
  z.strictObject({
    type: z.literal('number'),
    title,
    description: description.optional(),
    default: z.number(),
    min: z.number().optional(),
    max: z.number().optional(),
  }),
])
export type ModSettingField = z.output<typeof settingField>

/** The value schema of a mod's settings, built from its manifest; unknown keys are refused. */
export function modSettingsSchema(fields: Readonly<Record<string, ModSettingField>>) {
  const shape: Record<string, z.ZodType> = {}
  for (const [key, field] of Object.entries(fields)) {
    shape[key] = settingValueSchema(field).optional()
  }
  return z.strictObject(shape)
}

function settingValueSchema(field: ModSettingField): z.ZodType {
  switch (field.type) {
    case 'string': {
      const text = z.string().max(field.maxLength)
      return field.options === undefined ? text : text.refine((value) => field.options?.includes(value) === true)
    }
    case 'boolean':
      return z.boolean()
    case 'number':
      return z
        .number()
        .refine((value) => field.min === undefined || value >= field.min, `At least ${String(field.min)}`)
        .refine((value) => field.max === undefined || value <= field.max, `At most ${String(field.max)}`)
  }
}
