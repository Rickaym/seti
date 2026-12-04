import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { MOD_ASSETS_DIR } from '../src/mods/mod-assets'

/** One folder a bundled mod ships as is, served at /mod-assets/<mod>/<name>/. */
export interface ModAssetFolder {
  mod: string
  name: string
  dir: string
}

/** What bundled mods' package.json files ask of the build under their `seti` field. */
export interface ModBuildNeeds {
  assets: ModAssetFolder[]
  /** Libraries whose chunks stay out of the precache and load when a view first needs them. */
  onDemand: string[]
}

const NAME = /^[a-z0-9][a-z0-9-]*$/

interface SetiField {
  assets?: Record<string, string>
  onDemand?: string[]
}

function setiField(file: string): SetiField {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { seti?: SetiField }
  return parsed.seti ?? {}
}

/** Reads each bundled mod's `seti.assets` and `seti.onDemand`; folders stay inside the mod. */
export function modBuildNeeds(modsDir: string): ModBuildNeeds {
  const needs: ModBuildNeeds = { assets: [], onDemand: [] }
  for (const mod of fs.readdirSync(modsDir).sort((a, b) => a.localeCompare(b))) {
    const file = path.join(modsDir, mod, 'package.json')
    if (!fs.existsSync(file)) {
      continue
    }
    const { assets = {}, onDemand = [] } = setiField(file)
    for (const [name, relative] of Object.entries(assets)) {
      const dir = path.resolve(modsDir, mod, relative)
      if (!NAME.test(name) || !dir.startsWith(path.join(modsDir, mod) + path.sep)) {
        throw new Error(`${mod}: the asset folder ${name} must be a plain name for a folder inside the mod`)
      }
      needs.assets.push({ mod, name, dir })
    }
    needs.onDemand.push(...onDemand)
  }
  return needs
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, (char) => `\\${char}`)

/** Matches a module inside any of the libraries, installed flat or under pnpm's store. */
export function libraryPattern(libraries: readonly string[]): RegExp {
  if (libraries.length === 0) {
    return /$^/
  }
  const names = libraries.map((library) => library.split('/').map(escaped).join('[\\\\/]')).join('|')
  return new RegExp(
    `[\\\\/]node_modules[\\\\/](?:\\.pnpm[\\\\/][^\\\\/]+[\\\\/]node_modules[\\\\/])?(?:${names})[\\\\/]`,
  )
}

function filesIn(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
}

/** The build path of a file in a mod's asset folder. */
export const assetPath = (folder: ModAssetFolder, file: string) =>
  `${MOD_ASSETS_DIR}/${folder.mod}/${folder.name}/${file}`

/** The file a dev server request names inside an asset folder, or null. */
function devFile(folders: readonly ModAssetFolder[], pathname: string): string | null {
  for (const folder of folders) {
    const prefix = `/${assetPath(folder, '')}`
    if (pathname.startsWith(prefix)) {
      const file = path.resolve(folder.dir, decodeURIComponent(pathname.slice(prefix.length)))
      return file.startsWith(folder.dir + path.sep) && fs.existsSync(file) ? file : null
    }
  }
  return null
}

/** Adds each asset folder to the build under its fixed path, and serves it the same way in dev. */
export function modAssets(folders: readonly ModAssetFolder[]): Plugin {
  return {
    name: 'seti-mod-assets',
    generateBundle() {
      for (const folder of folders) {
        for (const file of filesIn(folder.dir)) {
          this.emitFile({
            type: 'asset',
            fileName: assetPath(folder, file),
            source: fs.readFileSync(path.join(folder.dir, file)),
          })
        }
      }
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = devFile(folders, (request.url ?? '/').split('?')[0] ?? '/')
        if (file === null) {
          next()
          return
        }
        fs.createReadStream(file).pipe(response)
      })
    },
  }
}
