import { PUBLIC_ACCESS } from './config.js'

/** The one address a direct sign-in comes back to, on Seti's own host. */
export const MCP_CALLBACK_PATH = '/api/mcp/auth/callback'

/** The redirect URI of Seti's callback, or null while SETI_PUBLIC_URL is unset. */
export const directRedirectUri = (origin: string | null = PUBLIC_ACCESS?.origin ?? null): string | null =>
  origin === null ? null : `${origin}${MCP_CALLBACK_PATH}`
