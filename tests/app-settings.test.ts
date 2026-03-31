import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { readConfig } from '../server/config.js'
import { createAppSettingsService } from '../server/services/app-settings.js'

describe('app settings service', () => {
  let tempDir: string
  let settingsPath: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zsxq-settings-'))
    settingsPath = path.join(tempDir, 'app-settings.json')
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('returns default settings when no persisted file exists', async () => {
    const service = createAppSettingsService({
      filePath: settingsPath,
      defaults: {
        preserveLogin: true,
        maxConcurrentGroups: 2,
        autoRetryCount: 2,
        markdownOutputDir: 'E:/tmp/output/md',
        htmlOutputDir: 'E:/tmp/output/html',
      },
    })

    const settings = await service.read()

    expect(settings.preserveLogin).toBe(true)
    expect(settings.maxConcurrentGroups).toBe(2)
    expect(settings.autoRetryCount).toBe(2)
    expect(settings.markdownOutputDir).toContain('/md')
    expect(settings.htmlOutputDir).toContain('/html')
  })

  it('saves settings and normalizes configurable bounds', async () => {
    const service = createAppSettingsService({
      filePath: settingsPath,
      defaults: {
        preserveLogin: true,
        maxConcurrentGroups: 2,
        autoRetryCount: 2,
        markdownOutputDir: 'E:/tmp/output/md',
        htmlOutputDir: 'E:/tmp/output/html',
      },
    })

    const saved = await service.save({
      preserveLogin: false,
      maxConcurrentGroups: 99,
      autoRetryCount: -4,
      markdownOutputDir: 'E:/archive/md',
      htmlOutputDir: 'E:/archive/html',
    })

    expect(saved).toEqual({
      preserveLogin: false,
      maxConcurrentGroups: 6,
      autoRetryCount: 0,
      markdownOutputDir: 'E:/archive/md',
      htmlOutputDir: 'E:/archive/html',
    })
  })

  it('lets readConfig load defaults from the app settings file', async () => {
    const service = createAppSettingsService({
      filePath: settingsPath,
      defaults: {
        preserveLogin: true,
        maxConcurrentGroups: 2,
        autoRetryCount: 2,
        markdownOutputDir: path.join(tempDir, 'markdown'),
        htmlOutputDir: path.join(tempDir, 'html'),
      },
    })

    await service.save({
      preserveLogin: false,
      maxConcurrentGroups: 3,
      autoRetryCount: 1,
      markdownOutputDir: path.join(tempDir, 'custom-md'),
      htmlOutputDir: path.join(tempDir, 'custom-html'),
    })

    const config = readConfig({
      APP_SETTINGS_PATH: settingsPath,
      RUNTIME_CREDENTIALS_PATH: path.join(tempDir, '.local', 'credentials.json'),
      ZSXQ_ACCESS_TOKEN: 'token',
      ZSXQ_GROUP_ID: '48884222841448',
    })

    expect(config.appSettingsPath).toBe(path.resolve(settingsPath))
    expect(config.appSettings).toBeDefined()
    expect(config.appSettings?.preserveLogin).toBe(false)
    expect(config.appSettings?.maxConcurrentGroups).toBe(3)
    expect(config.appSettings?.autoRetryCount).toBe(1)
    expect(config.appSettings?.markdownOutputDir).toBe(path.join(tempDir, 'custom-md'))
    expect(config.appSettings?.htmlOutputDir).toBe(path.join(tempDir, 'custom-html'))
  })
})
