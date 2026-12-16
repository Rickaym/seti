import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  type EaIndexStatus,
  type EaSearchHit,
  type EaSearchResult,
  type eaSearchQuery,
} from '@seti/shared'
import type { z } from 'zod'
import { sql, tasks } from './db.js'
import { prDocs, subagentNames, taskDocs } from './ea-index-docs.js'
import { queryEmbedder, type Embedder } from './embeddings.js'
import { errorText } from './error-text.js'
import type { OpenPr } from './github.js'
import { redactCredentials } from './scrub.js'
import { meaningMissing, meaningOff, pgvectorFix } from './search-meaning.js'
import { bestByWords, fuse, nearestTo, queryIntent, queryWords, sentences, snippetAt } from './search-rank.js'
import { doctorProbes } from './store/doctor.js'
import { eaIndex, type DocDetail, type SearchFilter } from './store/ea-index.js'
import { subtaskBriefs } from './subtask-cache.js'

const PAGE_ROWS = 200
const EMBED_BATCH = 64
const CANDIDATES = 40
/** Hits matched by meaning alone whose nearest sentence is looked up, with at most this many each. */
const MEANING_SNIPPETS = 5
const SENTENCES_EACH = 12

type SearchInput = z.output<typeof eaSearchQuery>

/** Indexes the task's messages since the last pass; the number of documents added. */
export async function indexTask(taskId: string): Promise<number> {
  const task = await tasks.get(taskId)
  if (!task) {
    return 0
  }
  let cursor = await eaIndex.cursor(taskId)
  let added = 0
  let subagents: Map<string, string> | null = null
  for (;;) {
    const rows = await eaIndex.messagesAfter(taskId, cursor, PAGE_ROWS)
    const last = rows.at(-1)
    if (last === undefined) {
      return added
    }
    subagents ??= subagentNames(await subtaskBriefs(taskId, null))
    added += await eaIndex.add(taskDocs(task, rows, subagents))
    cursor = last.id
    await eaIndex.setCursor(taskId, cursor)
  }
}

/** Indexes the descriptions of open PRs, replacing those that changed. */
export async function indexPrs(prs: readonly OpenPr[]): Promise<number> {
  let added = 0
  for (const pr of prs) {
    const docs = prDocs(pr)
    await eaIndex.prune(
      `pr:${pr.url}`,
      'pr_body',
      docs.map((doc) => doc.hash),
    )
    added += await eaIndex.add(docs)
  }
  return added
}

const embeddingInput = (doc: { title: string; body: string }) =>
  doc.title === '' ? doc.body : `${doc.title}\n\n${doc.body}`

/** Embeds documents that have no embedding yet, newest first; the number embedded. */
export async function embedPending(embedder: Embedder, max = Number.MAX_SAFE_INTEGER): Promise<number> {
  let done = 0
  while (done < max) {
    const batch = await eaIndex.unembedded(Math.min(EMBED_BATCH, max - done))
    if (batch.length === 0) {
      return done
    }
    const vectors = await embedder.embed(batch.map(embeddingInput))
    const rows = batch.map((doc, index) => ({ id: doc.id, embedding: vectors[index] ?? [] }))
    if (!(await eaIndex.setEmbeddings(rows, space))) {
      return done
    }
    done += batch.length
  }
  return done
}

const SAME_START_CHARS = 80

/** Drops hits that open like a better one, as a turn's result repeating the agent's last words. */
function distinct(hits: readonly EaSearchHit[]): EaSearchHit[] {
  const seen = new Set<string>()
  return hits.filter((hit) => {
    const start = `${hit.task_id ?? hit.pr_url ?? ''}:${hit.snippet.slice(0, SAME_START_CHARS).toLowerCase()}`
    const fresh = !seen.has(start)
    seen.add(start)
    return fresh
  })
}

let vectorReady = false
let embedder: Embedder | null = null
let embedQuery: ((query: string) => Promise<number[]>) | null = null
let embedError: string | null = null
let space = ''
let length = DEFAULT_EMBEDDING_DIMENSIONS

interface IndexOptions {
  vector: boolean
  embedder: Embedder | null
  /** The endpoint, model and length the vectors belong to; vectors of another are refused. */
  space?: string
  length?: number
}

/** Sets what search and indexing use; tests pass a fake embedder. */
export function configureIndex(options: IndexOptions): void {
  vectorReady = options.vector
  embedder = options.embedder
  embedQuery = options.embedder === null ? null : queryEmbedder(options.embedder)
  embedError = null
  space = options.space ?? ''
  length = options.length ?? DEFAULT_EMBEDDING_DIMENSIONS
}

/** Starts vector search once a database superuser has created pgvector, with no restart. */
export async function refreshVector(): Promise<void> {
  if (!vectorReady) {
    vectorReady = await eaIndex.enableVector(length, false)
  }
}

/** Embeds what is pending with the configured embedder, keeping why the last attempt failed. */
export async function embedPendingNow(): Promise<number> {
  if (embedder === null) {
    return 0
  }
  try {
    const done = await embedPending(embedder)
    embedError = null
    return done
  } catch (e) {
    embedError = redactCredentials(errorText(e))
    throw e
  }
}

export async function indexStatus(): Promise<EaIndexStatus> {
  const counts = await eaIndex.counts()
  const ready = { vector: vectorReady, embeddings: embedder !== null }
  const pgvector = vectorReady ? 'installed' : await doctorProbes.vector(sql)
  const fix = pgvector === 'installed' ? null : pgvectorFix(pgvector, await doctorProbes.serverVersion(sql))
  return { ...counts, ...ready, missing: meaningMissing(ready), pgvector, pgvector_fix: fix, embed_error: embedError }
}

/** The query's embedding, or null without embeddings or when the call fails. */
async function queryVector(query: string): Promise<number[] | null> {
  if (!vectorReady || embedQuery === null) {
    return null
  }
  try {
    return await embedQuery(query)
  } catch (e) {
    process.stderr.write(`ea search: ${errorText(e)}; searching text only\n`)
    return null
  }
}

async function nearest(vector: number[] | null, filter: SearchFilter, signal?: AbortSignal) {
  if (vector === null) {
    return null
  }
  try {
    return await eaIndex.vectorSearch(vector, filter, CANDIDATES, signal)
  } catch (e) {
    if (signal?.aborted === true) {
      throw e
    }
    process.stderr.write(`ea search: ${errorText(e)}; searching text only\n`)
    return null
  }
}

/** Each document's sentence that holds the most query words, as its index among its sentences. */
type Picked = Map<number, { all: string[]; index: number }>

/**
 * For the first hits matched by meaning alone, or every first hit of a question about a topic,
 * the sentence nearest the query in one embedding call; the first sentence when the call fails.
 */
async function pickByMeaning(
  picked: Picked,
  order: readonly number[],
  target: number[] | null,
  about: boolean,
): Promise<void> {
  const open = order
    .filter((id) => {
      const doc = picked.get(id)
      return doc !== undefined && (about || doc.index < 0) && doc.all.length > 1
    })
    .slice(0, MEANING_SNIPPETS)
  if (target === null || embedder === null || open.length === 0) {
    return
  }
  const asked = open.map((id) => (picked.get(id)?.all ?? []).slice(0, SENTENCES_EACH))
  try {
    const vectors = await embedder.embed(asked.flat())
    let at = 0
    open.forEach((id, n) => {
      const count = asked[n]?.length ?? 0
      const doc = picked.get(id)
      if (doc !== undefined) {
        doc.index = nearestTo(target, vectors.slice(at, at + count))
      }
      at += count
    })
  } catch (e) {
    process.stderr.write(`ea search: ${errorText(e)}; snippets start at the first sentence\n`)
  }
}

/** What picks a snippet: the hits in rank order, the query's words and vector, and its intent. */
interface SnippetQuery {
  order: readonly number[]
  words: readonly string[]
  target: number[] | null
  about: boolean
}

/** The snippet of each document: the sentence that matches the query best, by words or meaning. */
async function snippets(docs: readonly DocDetail[], query: SnippetQuery): Promise<Map<number, string>> {
  const picked: Picked = new Map(
    docs.map((doc) => {
      const all = sentences(redactCredentials(doc.body))
      return [doc.id, { all, index: bestByWords(all, query.words) }]
    }),
  )
  await pickByMeaning(picked, query.order, query.target, query.about)
  return new Map([...picked].map(([id, doc]) => [id, snippetAt(doc.all, Math.max(doc.index, 0))]))
}

/**
 * Full-text and, when available, vector search. A question about a topic searches for the topic
 * and leans on meaning. The query is embedded before any query runs and the queries run one at a
 * time, so a search holds at most one pooled connection, and none while it waits on an embedding.
 */
export async function searchIndex(input: SearchInput, now = Date.now(), signal?: AbortSignal): Promise<EaSearchResult> {
  const intent = queryIntent(input.q)
  const words = queryWords(intent.topic)
  const filter = { task_id: input.task ?? null, repo: input.repo ?? null }
  const embedded = input.mode === 'hybrid' ? await queryVector(intent.topic) : null
  const text = await eaIndex.textSearch(words, filter, CANDIDATES, signal)
  const vector = await nearest(embedded, filter, signal)
  const minMatch = input.min_match ?? 0
  const ranked = fuse(text, vector ?? [], now, intent.about)
    .filter((hit) => hit.text >= minMatch)
    .slice(0, input.limit * 2)
  const best = ranked[0]?.score ?? 1
  const order = ranked.map((hit) => hit.id)
  const docs = await eaIndex.details(order, signal)
  const details = new Map(docs.map((doc) => [doc.id, doc]))
  const target = vector === null ? null : embedded
  const snippetOf = await snippets(docs, { order, words, target, about: intent.about })
  const hits = ranked.flatMap((hit): EaSearchHit[] => {
    const doc = details.get(hit.id)
    if (doc === undefined) {
      return []
    }
    return [
      {
        kind: doc.kind,
        task_id: doc.task_id,
        task_title: doc.task_title,
        message_id: doc.message_id,
        pr_url: doc.pr_url,
        pr_title: doc.kind === 'pr_body' ? doc.title : null,
        repo: doc.repo,
        at: doc.at,
        snippet: snippetOf.get(hit.id) ?? '',
        score: Math.round((hit.score / best) * 1000) / 1000,
        archived: hit.archived,
      },
    ]
  })
  const off =
    input.mode === 'text' ? null : meaningOff({ vector: vectorReady, embeddings: embedQuery !== null }, vector !== null)
  return { mode: vector === null ? 'text' : 'hybrid', meaning_off: off, hits: distinct(hits).slice(0, input.limit) }
}
