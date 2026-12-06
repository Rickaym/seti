import path from 'node:path'
import { startFakeReleaseServer } from './fake-release-server.js'

const [root, port = '0'] = process.argv.slice(2)
if (root === undefined) {
  process.stderr.write('Usage: fake-release-cli <folder of v1.2.3 release folders> [port]\n')
  process.exit(2)
}
const server = await startFakeReleaseServer(path.resolve(root), Number(port))
process.stdout.write(`${server.repo}\n`)
