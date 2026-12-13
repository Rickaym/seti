import { z } from 'zod'

/** The version of the shape file's layout; a reader refuses any other. */
export const DB_SHAPE_FORMAT = 1

/** Formats a text column of times can hold, so a format an older Seti wrote shows by its share. */
export const TIME_FORMATS = [
  'iso_ms_z',
  'iso_s_z',
  'iso_us_z',
  'iso_offset',
  'iso_local',
  'sql',
  'date',
  'epoch_ms',
  'epoch_s',
] as const
export type TimeFormat = (typeof TIME_FORMATS)[number]

/** A name from Seti's schema or code: letters, digits and a few separators, never a path or host. */
const word = z.string().regex(/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/)
const share = z.number().min(0).max(1)
const count = z.number().int().nonnegative()
const spread = z.object({ p50: count, p95: count, max: count })

const jsonShape = z.object({
  /** The share of non-null values that are a JSON object or array. */
  share,
  /** Per top-level key named in Seti's code, the share of objects holding it; `*` any other. */
  keys: z.record(z.union([word, z.literal('*')]), share),
  depth_p95: count,
  array_p95: count,
})

/** One column, described by shape only; values appear only when they are Seti's own words. */
const dbShapeColumnSchema = z.object({
  type: z.string().regex(/^[a-z][a-z0-9 _[\]]*$/),
  /** The share of rows where the column is null. */
  nulls: share,
  /** Distinct non-null values, rounded to two significant figures. */
  distinct: count,
  /** In a column of at most 64 distinct values, each value that is one of Seti's words, by share. */
  values: z.record(word, share).optional(),
  /** How many distinct values such a column holds that are not Seti's words, counted only. */
  other_values: count.optional(),
  /** The share of non-null values that are true. */
  true_share: share.optional(),
  /** Byte lengths of non-null values. */
  bytes: spread.optional(),
  /** Element counts of a non-null array. */
  items: spread.optional(),
  /** For text that holds times, the share of non-null values in each format; `other` the rest. */
  formats: z.partialRecord(z.enum([...TIME_FORMATS, 'other']), share).optional(),
  /** The smallest and largest number, each as a signed power of ten. */
  range: z.object({ min: z.number(), max: z.number() }).optional(),
  json: jsonShape.optional(),
})
export type DbShapeColumn = z.infer<typeof dbShapeColumnSchema>

/** How many rows of a table point at each row of another through one foreign key. */
const fanOutSchema = z.object({
  columns: z.array(word).min(1),
  table: word,
  /** Rows per parent row that has any, as percentiles. */
  per_parent: spread,
  /** The share of the parent table's rows that at least one row points at. */
  parents: share,
})
export type DbShapeFanOut = z.infer<typeof fanOutSchema>

const tableSchema = z.object({
  /** Rows, rounded to two significant figures. */
  rows: count,
  columns: z.record(word, dbShapeColumnSchema),
  /** Columns that are not in Seti's schema, such as a mod's, counted only. */
  other_columns: count.optional(),
  references: z.array(fanOutSchema).optional(),
})
export type DbShapeTable = z.infer<typeof tableSchema>

/** What `seti db shape` writes: an install's database described with none of its data. */
export const dbShapeSchema = z.object({
  format: z.literal(DB_SHAPE_FORMAT),
  /** The newest migration the database had applied. */
  migration: count,
  /** The month it was taken, as yyyy-mm. */
  taken: z.string().regex(/^\d{4}-\d{2}$/),
  tables: z.record(word, tableSchema),
  /** Tables that are not in Seti's schema, counted only. */
  other_tables: count.optional(),
})
export type DbShape = z.infer<typeof dbShapeSchema>
