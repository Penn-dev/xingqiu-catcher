import 'dotenv/config'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import express from 'express'

import { readConfig } from './config.js'
import { createApp } from './create-app.js'

const config = readConfig()
const app = createApp(config)

const currentFile = fileURLToPath(import.meta.url)
const currentDir = path.dirname(currentFile)
const clientDir = path.resolve(currentDir, '../client')

app.use(express.static(clientDir))

app.get(/^(?!\/api\/).*/, async (request, response, next) => {
  if (request.path.startsWith('/api/')) {
    next()
    return
  }

  const indexPath = path.join(clientDir, 'index.html')
  try {
    const html = await fs.readFile(indexPath, 'utf8')
    response.type('html').send(html)
  } catch {
    response.status(503).send('Client bundle not found. Run "npm run build" or use "npm run dev".')
  }
})

app.listen(config.port, () => {
  console.log(`ZSXQ catcher is running at http://localhost:${config.port}`)
})
