import type { EaIndexStatus } from '@seti/shared'

/** The id of the Search card on the EA settings page, where links about matching land. */
export const SEARCH_CARD = 'search'

const count = (n: number) => n.toLocaleString('en')

/** How far the index is: every document embedded, or how many of them so far. */
export function embeddedText(status: EaIndexStatus): string {
  if (!status.embeddings) {
    return `${count(status.documents)} documents, none embedded`
  }
  return status.embedded >= status.documents
    ? `${count(status.documents)} documents, all embedded`
    : `${count(status.embedded)} of ${count(status.documents)} documents embedded`
}

/** The share of documents embedded, 0 to 100. */
export const embeddedShare = (status: EaIndexStatus): number =>
  status.documents === 0 ? 100 : Math.floor((status.embedded / status.documents) * 100)

/** The pgvector row's value: created, waiting for Seti to pick it up, or what to do. */
export function pgvectorText(status: EaIndexStatus): string {
  if (status.vector) {
    return 'Created'
  }
  if (status.pgvector === 'installed') {
    return 'Created; Seti starts using it within a minute'
  }
  return status.pgvector === 'available' ? 'Not created' : 'Not installed'
}

/** What the pgvector row asks for: nothing, the extension, or the package and then the extension. */
export function pgvectorHint(status: EaIndexStatus): string {
  if (status.pgvector_fix === null) {
    return 'The database extension that finds the nearest meanings.'
  }
  return status.pgvector === 'available'
    ? 'The package is on the database server; a database superuser creates the extension once. Seti picks it up within a minute.'
    : 'The package is not on the database server. Install it (the first line is for Debian or Ubuntu), then a database superuser creates the extension. Seti picks it up within a minute.'
}
