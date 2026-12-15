import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext, Page } from '@playwright/test'
import type { CapabilitiesSnapshot, McpCallbackAddress, McpServer, McpSignIn } from '@seti/shared'
import { paths } from './env.js'
import { expect } from './fixtures.js'

/** A public address set for Seti, other than the one the browser uses; sign-ins must not go there. */
export const PUBLIC_ORIGIN = 'https://seti.e2e.example'

/** How long a sign-in may take to start: Seti probes the servers again first. */
export const START_TIMEOUT_MS = 60_000

/** A sign-in waits this long for its callback; long enough for a sign-in, short enough to outwait. */
export const SIGN_IN_TTL_MS = 8000

/** A `claude` whose `mcp login` prints a link and waits for the pasted address, as the CLI does. */
function fakeLoginBin(): string {
  const dir = path.join(paths.root, 'fake-mcp-login')
  fs.mkdirSync(dir, { recursive: true })
  const bin = path.join(dir, 'claude')
  const script = [
    '#!/bin/sh',
    "echo 'Visit this URL to authorize:'",
    "echo '  https://auth.e2e.example/authorize?client_id=e2e-cli'",
    "printf 'Or paste the redirect URL here: '",
    'read -r line',
  ].join('\n')
  fs.writeFileSync(bin, `${script}\n`, { mode: 0o755 })
  return bin
}

export const DIRECT_ENV = {
  SETI_PUBLIC_URL: PUBLIC_ORIGIN,
  SETI_MCP_SIGN_IN_TTL_MS: String(SIGN_IN_TTL_MS),
  SETI_CLAUDE_BIN: fakeLoginBin(),
}

const PROBE_TIMEOUT_MS = 60_000

/** Probes until the server shows with the sign-in it should offer. */
export async function waitForSignIn(
  request: APIRequestContext,
  provider: { name: string; ensure: () => void },
  signIn: McpSignIn,
): Promise<void> {
  await expect
    .poll(
      async () => {
        provider.ensure()
        const res = await request.post('/api/capabilities/refresh', { data: {}, timeout: PROBE_TIMEOUT_MS })
        const { data } = (await res.json()) as { data: CapabilitiesSnapshot }
        return data.servers.find((server) => server.name === provider.name)?.sign_in
      },
      { timeout: PROBE_TIMEOUT_MS * 2 },
    )
    .toBe(signIn)
}

/** Gmail with its own OAuth client, as Seti serves it. */
export async function mockOwnClient(page: Page): Promise<void> {
  const gmail: McpServer = {
    name: 'gmail',
    status: 'needs-auth',
    scope: 'user',
    source: null,
    transport: { type: 'http', target: 'https://gmailmcp.googleapis.com/mcp/v1' },
    connector_id: null,
    server_version: null,
    error: null,
    tools: [],
    sign_in: 'required',
    own_client: true,
  }
  const snapshot: CapabilitiesSnapshot = {
    cwd: paths.home,
    probed_at: '2026-12-08T09:00:00.000Z',
    duration_ms: 900,
    pending_timed_out: false,
    account: { email: null, organization: null, subscription_type: null, api_provider: null },
    servers: [gmail],
    skill_groups: [],
    builtin_commands: [],
    subagents: [],
    models: [],
  }
  await page.route(/\/api\/capabilities(\/refresh)?(\?.*)?$/, async (route) =>
    route.fulfill({ json: { data: snapshot, meta: {} } }),
  )
}

/** What Seti answers on a loopback name Google does not accept, such as seti.localhost. */
export const REFUSED_ADDRESS: McpCallbackAddress = {
  redirect_uri: 'http://seti.localhost:3006/api/mcp/auth/callback',
  refusal:
    'Google does not accept seti.localhost in a redirect URI, and other providers may not. Open Seti on http://localhost:3006 to sign in.',
}

/** Seti's answer for where a sign-in from this page returns, as on a page at another address. */
export async function mockCallbackAddress(page: Page, address: McpCallbackAddress): Promise<void> {
  await page.route(/\/api\/mcp\/auth\/address$/, async (route) => route.fulfill({ json: { data: address, meta: {} } }))
}
