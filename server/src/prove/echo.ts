import { randomBytes } from 'node:crypto'

/**
 * A public HTTPS service that answers with the headers it received. The egress proxy adds a
 * connection's value on HTTPS port 443 only, which no local test server can take without root.
 */
export const ECHO_HOST = 'postman-echo.com'
export const ECHO_URL = `https://${ECHO_HOST}/headers`

/** The header the test connection adds. */
export const ECHO_HEADER = 'x-seti-proof'

/** The proof's test connection: a harmless random value, never a real secret. */
export interface Echo {
  value: string
}

export const testConnection = (): Echo => ({ value: `proof-${randomBytes(12).toString('hex')}` })
