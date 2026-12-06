import fs from 'node:fs'
import path from 'node:path'
import { removeReleaseDir } from '../owned-dirs.js'
import { releasesToRemove } from './prune.js'

const [root, ...protect] = process.argv.slice(2)
if (root === undefined) {
  process.stderr.write('Usage: prune-cli <releases folder> [release to keep]...\n')
  process.exit(2)
}
const releases = path.resolve(root)
for (const name of releasesToRemove(fs.readdirSync(releases), protect)) {
  const refusal = await removeReleaseDir(releases, name)
  process.stdout.write(refusal === null ? `removed ${name}\n` : `kept ${name}: ${refusal}\n`)
}
