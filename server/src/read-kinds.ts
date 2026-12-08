/** Claude Code's tools that only read files; a `Read` deny covers each of them. */
export const READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'NotebookRead', 'LS', 'Glob', 'Grep'])

/** Claude Code's tools that edit files; an `Edit` rule covers each of them. */
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** HTTP methods that only read. Every other method, a made-up one included, counts as a write. */
export const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whether an HTTP method may write: anything but a read method, in any case. */
export const writesWith = (method: string): boolean => !READ_METHODS.has(method.toUpperCase())
