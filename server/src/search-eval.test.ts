import { DEFAULT_EMBEDDING_DIMENSIONS, type EaSearchHit } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { messages, sql, tasks } from './db.js'
import { configureIndex, embedPending, indexTask, searchIndex } from './ea-index.js'
import { endpointEmbedder, hostEmbedderConfig, type Embedder } from './embeddings.js'
import { EVAL_QUERIES, EVAL_TASKS, type EvalQuery } from './search-eval-corpus.js'
import { eaIndex } from './store/ea-index.js'
import { assistant, toolUse } from './subtask-fixtures.js'
import { fakeEmbedder } from './test-embedder.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const DAY_MS = 86_400_000
const PLAN = 'plan: '
const LIMIT = 10
/** An OpenAI key to measure with a real model; without it a bag-of-words stands in for meaning. */
const REAL_KEY = process.env.SETI_SEARCH_EVAL_OPENAI_KEY ?? ''
const vectorAvailable = await eaIndex.enableVector(DEFAULT_EMBEDDING_DIMENSIONS)
const taskIds = new Map<string, string>()
const modes = new Set<string>()

const embedder = (): Embedder =>
  REAL_KEY === '' ? fakeEmbedder() : endpointEmbedder(hostEmbedderConfig(REAL_KEY), DEFAULT_EMBEDDING_DIMENSIONS)

async function seedCorpus(): Promise<void> {
  await sql`DELETE FROM task`
  await sql`DELETE FROM ea_doc`
  for (const task of EVAL_TASKS) {
    const id = `eval-${task.key}`
    taskIds.set(task.key, id)
    await tasks.insert({ id, title: task.title, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    const at = new Date(NOW - task.age * DAY_MS).toISOString()
    for (const line of task.lines) {
      const body = line.startsWith('> ')
        ? { kind: 'prompt' as const, payload: { text: line.slice(2) } }
        : assistant([
            line.startsWith(PLAN)
              ? toolUse('p1', 'ExitPlanMode', { plan: line.slice(PLAN.length) })
              : { type: 'text', text: line },
          ])
      const row = await messages.insert(id, body, [])
      await sql`UPDATE task_message SET created_at = ${at} WHERE id = ${row.id}`
    }
    await indexTask(id)
  }
}

interface Graded {
  query: EvalQuery
  /** 1-based place of the first hit of the answering task, or 0 when it is not in the hits. */
  place: number
  /** Whether a hit of the answering task shows the sentence that answers. */
  snippet: boolean
}

function grade(query: EvalQuery, hits: readonly EaSearchHit[]): Graded {
  const task = taskIds.get(query.task) ?? ''
  const own = hits.filter((hit) => hit.task_id === task)
  const answers = query.sentence.map((words) => words.toLowerCase())
  const snippet = own.some((hit) => answers.some((words) => hit.snippet.toLowerCase().includes(words)))
  if (!snippet && process.env.SETI_SEARCH_EVAL_REPORT === '1') {
    process.stdout.write(`  snippets for "${query.q}": ${own.map((hit) => hit.snippet).join(' | ')}\n`)
  }
  return { query, place: hits.findIndex((hit) => hit.task_id === task) + 1, snippet }
}

interface Rates {
  at1: number
  at3: number
  mrr: number
  snippet: number
}

function rates(graded: readonly Graded[]): Rates {
  const share = (pass: (one: Graded) => boolean) => graded.filter(pass).length / Math.max(graded.length, 1)
  const round = (n: number) => Math.round(n * 100) / 100
  return {
    at1: round(share((one) => one.place === 1)),
    at3: round(share((one) => one.place > 0 && one.place <= 3)),
    mrr: round(graded.reduce((sum, one) => sum + (one.place === 0 ? 0 : 1 / one.place), 0) / graded.length),
    snippet: round(share((one) => one.snippet)),
  }
}

async function run(mode: 'text' | 'hybrid'): Promise<Graded[]> {
  const graded: Graded[] = []
  for (const query of EVAL_QUERIES) {
    const found = await searchIndex({ q: query.q, mode, limit: LIMIT }, NOW)
    modes.add(found.mode)
    graded.push(grade(query, found.hits))
  }
  return graded
}

function report(mode: string, graded: readonly Graded[]): void {
  if (process.env.SETI_SEARCH_EVAL_REPORT !== '1') {
    return
  }
  const lines = graded.map((one) => `  ${String(one.place).padStart(2)} ${one.snippet ? 's' : '-'} ${one.query.q}`)
  const kinds = ['words', 'meaning'] as const
  const summary = kinds.map((kind) => `${kind} ${JSON.stringify(rates(graded.filter((g) => g.query.kind === kind)))}`)
  process.stdout.write(
    `search eval, ${mode} (${[...modes].join(', ')}):\n${lines.join('\n')}\n  ${summary.join('\n  ')}\n`,
  )
}

beforeAll(async () => {
  configureIndex({ vector: vectorAvailable, embedder: embedder() })
  await seedCorpus()
  await embedPending(embedder())
})

describe('search evaluation', () => {
  it('finds the conversation that answers a query by its words', async () => {
    const graded = await run('text')
    report('text', graded)
    const words = rates(graded.filter((one) => one.query.kind === 'words'))
    expect(words.at1).toBeGreaterThanOrEqual(0.9)
    expect(words.snippet).toBeGreaterThanOrEqual(0.9)
    expect(rates(graded.filter((one) => one.query.kind === 'meaning')).at3).toBeGreaterThanOrEqual(0.6)
  })

  it.runIf(vectorAvailable)('finds it by meaning when the query shares few of its words', async () => {
    const graded = await run('hybrid')
    report('hybrid', graded)
    expect(rates(graded.filter((one) => one.query.kind === 'words')).at1).toBeGreaterThanOrEqual(0.9)
    if (REAL_KEY !== '') {
      expect(rates(graded.filter((one) => one.query.kind === 'meaning')).at3).toBeGreaterThanOrEqual(0.9)
    }
  })
})
