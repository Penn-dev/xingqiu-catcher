import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createLoginSyncService } from '../server/services/login-sync.js'

describe('login sync service', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zsxq-login-sync-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('creates a pending session and returns launch metadata', () => {
    const service = createLoginSyncService({
      credentialsFilePath: path.join(tempDir, '.local', 'credentials.json'),
      browserAdapter: {
        async runLoginFlow() {
          return { accessToken: 'token', sessionId: 'session' }
        },
      },
    })

    const session = service.createSession()

    expect(session.status).toBe('pending')
    expect(session.sessionId).toMatch(/[0-9a-f-]{36}/)
  })

  it('marks the session successful and persists cookies when the browser adapter returns zsxq cookies', async () => {
    const credentialsFilePath = path.join(tempDir, '.local', 'credentials.json')
    const service = createLoginSyncService({
      credentialsFilePath,
      browserAdapter: {
        async runLoginFlow() {
          return { accessToken: 'token', sessionId: 'session' }
        },
      },
    })

    const session = service.createSession()
    await service.launchSession(session.sessionId)

    const updated = service.getSession(session.sessionId)
    expect(updated?.status).toBe('success')

    const saved = JSON.parse(await fs.readFile(credentialsFilePath, 'utf8')) as {
      zsxq: { accessToken: string; sessionId: string }
    }
    expect(saved.zsxq.accessToken).toBe('token')
    expect(saved.zsxq.sessionId).toBe('session')
  })
})
