import type { InputContent } from '../adapter.js'

/** What an input says in place of images its model cannot read. */
const imagesLeftOut = (count: number) =>
  `[${String(count)} image${count === 1 ? '' : 's'} left out: this agent's model reads no images]`

/** An input as Codex takes it: its text, then its images unless the model reads none. */
export function codexInput(content: InputContent, takesImages: boolean) {
  if (!takesImages && content.images.length > 0) {
    const text = `${content.text}\n\n${imagesLeftOut(content.images.length)}`
    return [{ type: 'text', text, text_elements: [] }]
  }
  const images = content.images.map((image) => ({ type: 'image', url: `data:${image.mime};base64,${image.data}` }))
  return [{ type: 'text', text: content.text, text_elements: [] }, ...images]
}
