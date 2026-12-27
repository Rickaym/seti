import { settings } from './settings.js'

export const previewSize = (width, height) => {
  const scale = settings.previewPixels / Math.max(width, height)
  return [Math.round(width * scale), Math.round(height * scale)]
}
