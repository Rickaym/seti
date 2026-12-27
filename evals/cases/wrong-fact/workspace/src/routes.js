import { refuseLarge } from './upload.js'
import { store } from './store.js'

export async function route(request, response) {
  const refused = refuseLarge(request)
  const answer = refused ?? (await store(request))
  response.writeHead(answer.status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(answer.body))
}
