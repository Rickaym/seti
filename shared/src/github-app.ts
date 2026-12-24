import { z } from 'zod'

/** A GitHub App's client id (Iv1.0123abcd, Iv23li...) or its numeric App id. */
const CLIENT_ID = /^(?:Iv[A-Za-z0-9.]{1,62}|\d{1,20})$/

const PEM_KEY = /^-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+-----END (?:RSA )?PRIVATE KEY-----$/

/** The App a credential signs agents in to GitHub as: its client id and private key file. */
export const githubAppInput = z.object({
  client_id: z.string().trim().regex(CLIENT_ID, "Use the App's client id, such as Iv1.0123abcd, or its App id"),
  private_key: z
    .string()
    .trim()
    .max(16_384, 'A GitHub App key file is a few kilobytes')
    .regex(PEM_KEY, 'Paste the whole .pem file GitHub gave you, BEGIN and END lines included'),
})
export type GitHubAppInput = z.input<typeof githubAppInput>

/** A credential's GitHub App as the API shows it: what GitHub said at the last sign-in, no key. */
export interface ProfileGitHubApp {
  /** Null only when the stored App cannot be opened. */
  client_id: string | null
  /** The App's display name. */
  name: string | null
  /** The login its comments, reviews and pushes show, such as octo-app[bot]. */
  bot: string | null
  /** Users and organizations it is installed on, lower case. */
  owners: string[]
  /** What the App may do, as GitHub names it: contents read, pull_requests write. */
  permissions: Record<string, string>
  /** Why the last sign-in or token failed, with no key or token; null after a success. */
  error: string | null
  /** When Seti last signed in as the App; null before the first time since a restart. */
  checked_at: string | null
  updated_at: string
}
