import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Loads the settings file the service loads, SETI_HOME/seti.env unless `file` names another,
 * before config.js reads the environment; variables set in the shell win. Returns the file read,
 * or null when there is none.
 */
export function loadSettingsFile(file?: string): string | null {
  const home = process.env.SETI_HOME ?? path.join(os.homedir(), '.seti')
  const envFile = file ?? path.join(home, 'seti.env')
  if (!fs.existsSync(envFile)) {
    return null
  }
  process.loadEnvFile(envFile)
  return envFile
}
