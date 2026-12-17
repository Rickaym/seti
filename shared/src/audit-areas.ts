/** The areas the audit log groups its events by, the first part of each kind. */
export const AUDIT_AREAS = [
  'task',
  'agent',
  'repo',
  'context',
  'mcp',
  'plugin',
  'shared_tool',
  'pr',
  'account',
  'seti',
  'ea',
  'team',
  'workspace',
  'mod',
  'dream',
  'system',
] as const
export type AuditArea = (typeof AUDIT_AREAS)[number]
