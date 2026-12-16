/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build, defineConfig, type Plugin, type Rolldown } from 'vite'
import { swapIn, tagBuild } from './build/dist-swap'
import { libraryPattern, modAssets, modBuildNeeds } from './build/mod-assets'
import { HASHED_PREFIX, type Precache } from './sw/precache'

const SW_SOURCE = path.resolve(import.meta.dirname, 'sw/sw.ts')
const SW_FILE = 'sw.js'
/** The served build; a build is made beside it and swapped in whole when it is complete. */
const LIVE_DIR = path.resolve(import.meta.dirname, 'dist')
const STAGING = path.resolve(import.meta.dirname, 'node_modules/.seti-dist')
const PRECACHE_PLACEHOLDER = /(["'`])__SETI_PRECACHE__\1/

const MOD_NEEDS = modBuildNeeds(path.resolve(import.meta.dirname, '../mods'))
/** Viewer libraries the precache leaves out; they load from the network when a viewer first opens. */
const ON_DEMAND_MODULE = libraryPattern(MOD_NEEDS.onDemand)
/** Mods' asset folders, the sheet worker and the icon fonts load only when a view asks for them. */
const ON_DEMAND_ASSET = /^(assets\/sheet-worker-[\w-]+\.js|assets\/nerd-symbols-[\w-]+\.woff2|mod-assets\/.+)$/
/** Terminal fonts besides the default download only when a terminal uses one. */
const TERMINAL_FONT_ASSET = /^assets\/(fira-code|cascadia-code|ibm-plex-mono|source-code-pro)-[\w-]+\.woff2?$/

/** Chunks only an on-demand library reaches, with their styles and files, and on-demand assets. */
function onDemandFiles(bundle: Rolldown.OutputBundle): Set<string> {
  const chunks = Object.values(bundle).filter((file): file is Rolldown.OutputChunk => file.type === 'chunk')
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
  const app = new Set<string>()
  const queue = chunks.filter((chunk) => chunk.isEntry)
  for (let chunk = queue.pop(); chunk !== undefined; chunk = queue.pop()) {
    if (app.has(chunk.fileName) || ON_DEMAND_MODULE.test(chunk.facadeModuleId ?? '')) {
      continue
    }
    app.add(chunk.fileName)
    for (const name of [...chunk.imports, ...chunk.dynamicImports]) {
      const next = byName.get(name)
      if (next !== undefined) {
        queue.push(next)
      }
    }
  }
  const lazy = chunks.filter((chunk) => !app.has(chunk.fileName))
  const appFiles = new Set(chunks.filter((chunk) => app.has(chunk.fileName)).flatMap(chunkAssets))
  const lazyFiles = lazy.flatMap(chunkAssets).filter((name) => !appFiles.has(name))
  const assets = Object.keys(bundle).filter((name) => ON_DEMAND_ASSET.test(name) || TERMINAL_FONT_ASSET.test(name))
  return new Set([...lazy.map((chunk) => chunk.fileName), ...lazyFiles, ...assets])
}

/** The stylesheets and files, such as fonts, a chunk brings in. */
const chunkAssets = (chunk: Rolldown.OutputChunk) => [
  ...(chunk.viteMetadata?.importedCss ?? []),
  ...(chunk.viteMetadata?.importedAssets ?? []),
]

/** Entry chunks with their static imports and stylesheets: the files the first page loads. */
function initialFiles(bundle: Rolldown.OutputBundle): Set<string> {
  const chunks = new Map(
    Object.values(bundle)
      .filter((file): file is Rolldown.OutputChunk => file.type === 'chunk')
      .map((chunk) => [chunk.fileName, chunk]),
  )
  const initial = new Set<string>()
  const queue = [...chunks.values()].filter((chunk) => chunk.isEntry)
  for (let chunk = queue.pop(); chunk !== undefined; chunk = queue.pop()) {
    if (initial.has(chunk.fileName)) {
      continue
    }
    initial.add(chunk.fileName)
    for (const css of chunk.viteMetadata?.importedCss ?? []) {
      initial.add(css)
    }
    for (const name of chunk.imports) {
      const next = chunks.get(name)
      if (next !== undefined) {
        queue.push(next)
      }
    }
  }
  return initial
}

function builtFiles(dir: string, skip: ReadonlySet<string>): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((file) => file !== SW_FILE && !file.endsWith('.map') && !skip.has(file))
    .sort((a, b) => a.localeCompare(b))
}

/** Builds sw.js on its own with every import inlined, since a classic worker script cannot import. */
async function buildWorker(outDir: string): Promise<void> {
  await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      rolldownOptions: { input: SW_SOURCE, output: { format: 'iife', entryFileNames: SW_FILE } },
    },
  })
}

/** Writes sw.js at the root of the build with the built files and their content hash baked in. */
function serviceWorker(): Plugin {
  let outDir = ''
  let onDemand = new Set<string>()
  let initial = new Set<string>()
  let emitted = new Set<string>()
  return {
    name: 'seti-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    generateBundle(_options, bundle) {
      onDemand = onDemandFiles(bundle)
      initial = initialFiles(bundle)
      emitted = new Set(Object.keys(bundle))
    },
    async writeBundle() {
      await buildWorker(outDir)
      const files = builtFiles(outDir, onDemand)
      const assets = files.filter((file) => `/${file}`.startsWith(HASHED_PREFIX))
      const unhashed = assets.filter((file) => !emitted.has(file))
      if (unhashed.length > 0) {
        throw new Error(`${HASHED_PREFIX} holds files the build did not name: ${unhashed.join(', ')}`)
      }
      const hash = createHash('sha256')
      for (const file of files) {
        hash.update(file).update(fs.readFileSync(path.join(outDir, file)))
      }
      const precache: Precache = {
        version: hash.digest('hex').slice(0, 16),
        urls: files.map((file) => `/${file}`),
        lazy: assets.filter((file) => !initial.has(file)).map((file) => `/${file}`),
      }
      const swPath = path.join(outDir, SW_FILE)
      const code = fs.readFileSync(swPath, 'utf8')
      if (!PRECACHE_PLACEHOLDER.test(code)) {
        throw new Error(`${SW_FILE} lost its precache placeholder`)
      }
      fs.writeFileSync(
        swPath,
        code.replace(PRECACHE_PLACEHOLDER, () => JSON.stringify(JSON.stringify(precache))),
      )
      const indexPath = path.join(outDir, 'index.html')
      fs.writeFileSync(indexPath, tagBuild(fs.readFileSync(indexPath, 'utf8'), precache.version))
      swapIn({ staged: outDir, live: LIVE_DIR, retired: path.join(STAGING, 'retired'), id: precache.version })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), modAssets(MOD_NEEDS.assets), serviceWorker()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3006' },
    },
  },
  build: {
    outDir: path.join(STAGING, 'next'),
    emptyOutDir: true,
    /** Maps for the e2e impact map, which reads which sources each spec ran; never in a release. */
    sourcemap: process.env.SETI_UI_SOURCEMAP === '1' ? 'hidden' : false,
  },
  test: {
    // pnpm test runs packages in parallel; the default cache at the workspace root is shared.
    fsModuleCachePath: 'node_modules/.vitest-cache',
  },
})
