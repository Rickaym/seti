import type { SurfaceParts } from './DrawingsSurface.js'

/** Makes a drawing and shows it. */
export async function newDrawing({ api, client, place }: Omit<SurfaceParts, 'Canvas'>): Promise<void> {
  try {
    const made = await client.create()
    client.show(made.id)
    place.setOpen(true)
  } catch (e) {
    api.kit.fail('Could not start a drawing', api.kit.errorText(e))
  }
}
