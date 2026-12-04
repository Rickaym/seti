/** Where the build serves bundled mods' asset folders, outside the precache. */
export const MOD_ASSETS_DIR = 'mod-assets'

/** The address of one asset folder of a bundled mod, ending in `/`. */
export const modAssetUrl = (mod: string, name: string) =>
  `/${MOD_ASSETS_DIR}/${encodeURIComponent(mod)}/${encodeURIComponent(name)}/`
