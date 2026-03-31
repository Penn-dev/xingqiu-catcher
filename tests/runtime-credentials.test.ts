import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  loadRuntimeCredentials,
  saveRuntimeCredentials,
  type RuntimeCredentialsStore,
} from '../server/services/runtime-credentials.js'

describe('runtime credentials', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zsxq-runtime-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('returns an empty store when the runtime credentials file does not exist', async () => {
    const state = await loadRuntimeCredentials(path.join(tempDir, '.local', 'credentials.json'))
    expect(state).toEqual({ zsxq: null })
  })

  it('persists and reloads zsxq credentials', async () => {
    const filePath = path.join(tempDir, '.local', 'credentials.json')
    const payload: RuntimeCredentialsStore = {
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        updatedAt: '2026-03-31T12:00:00.000+08:00',
        source: 'playwright-sync',
      },
    }

    await saveRuntimeCredentials(filePath, payload)

    await expect(loadRuntimeCredentials(filePath)).resolves.toEqual(payload)
  })
})
