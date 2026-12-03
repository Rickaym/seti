/** Whether every stored event still links to the one before it and matches its hash. */
export interface AuditChainStatus {
  ok: boolean
  /** Events whose link and hash were checked. */
  checked: number
  /** The newest event the chain recorded, and its hash, as written to the journal each day. */
  head_id: number
  head_hash: string
  /** The first event that failed, or null when the chain is intact. */
  broken_at: number | null
  problem: string | null
}

export interface AuditStatus {
  retention_days: number
  chain: AuditChainStatus
}
