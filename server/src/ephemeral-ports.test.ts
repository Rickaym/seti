import { describe, expect, it } from 'vitest'
import { PORT } from './config.js'
import { ephemeralClash } from './ephemeral-ports.js'

function files(range: string, reserved = '') {
  return (file: string): string | null => {
    if (file.endsWith('ip_local_port_range')) {
      return range
    }
    return file.endsWith('ip_local_reserved_ports') ? reserved : null
  }
}

describe("the machine's ephemeral port range", () => {
  it('is fine where it leaves out every guarded port', () => {
    expect(ephemeralClash(files('65000\t65001'))).toBeNull()
  })

  it('refuses Host network where it covers PostgreSQL, Redis or Seti, unless the port is reserved', () => {
    expect(ephemeralClash(files('1024\t65535'))).toMatch(/port \d+, which/)
    expect(ephemeralClash(files('5000\t6000'))).toContain('port 5432, which PostgreSQL uses')
    expect(ephemeralClash(files('5000\t6000', '5000-5500'))).toBeNull()
    if (PORT > 0) {
      expect(ephemeralClash(files(`${String(PORT)}\t${String(PORT)}`))).toContain(`port ${String(PORT)}, which`)
    }
  })

  it('reads nothing into a range it cannot read', () => {
    expect(ephemeralClash(() => null)).toBeNull()
  })
})
