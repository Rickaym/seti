import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

export async function store(request) {
  const id = randomUUID()
  await pipeline(request, createWriteStream(`/data/files/${id}`))
  return { status: 201, body: { id } }
}
