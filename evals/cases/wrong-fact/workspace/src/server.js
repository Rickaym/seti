import { createServer } from 'node:http'
import { route } from './routes.js'
import { settings } from './settings.js'

createServer(route).listen(settings.port)
