import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'

import type { AppSettings } from '../../shared/contracts.js'

type CreateAppSettingsServiceOptions = {
  filePath: string
  defaults: AppSettings
}

export function createAppSettingsService(options: CreateAppSettingsServiceOptions) {
  async function read(): Promise<AppSettings> {
    try {
      const raw = await fsPromises.readFile(options.filePath, 'utf8')
      return normalizeAppSettings(JSON.parse(raw) as unknown, options.defaults)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return normalizeAppSettings(null, options.defaults)
      }

      throw error
    }
  }

  async function save(input: Partial<AppSettings>): Promise<AppSettings> {
    const next = normalizeAppSettings({ ...(await read()), ...input }, options.defaults)
    await fsPromises.mkdir(path.dirname(options.filePath), { recursive: true })
    await fsPromises.writeFile(options.filePath, JSON.stringify(next, null, 2), 'utf8')
    return next
  }

  return { read, save }
}

export function readAppSettingsSync(filePath: string, defaults: AppSettings): AppSettings {
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    return normalizeAppSettings(JSON.parse(raw) as unknown, defaults)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return normalizeAppSettings(null, defaults)
    }

    throw error
  }
}

function normalizeAppSettings(raw: unknown, defaults: AppSettings): AppSettings {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}

  return {
    preserveLogin: typeof record.preserveLogin === 'boolean' ? record.preserveLogin : defaults.preserveLogin,
    maxConcurrentGroups: normalizeBoundedInteger(record.maxConcurrentGroups, defaults.maxConcurrentGroups, 1, 6),
    autoRetryCount: normalizeBoundedInteger(record.autoRetryCount, defaults.autoRetryCount, 0, 5),
    markdownOutputDir:
      typeof record.markdownOutputDir === 'string' && record.markdownOutputDir.trim().length > 0
        ? record.markdownOutputDir
        : defaults.markdownOutputDir,
    htmlOutputDir:
      typeof record.htmlOutputDir === 'string' && record.htmlOutputDir.trim().length > 0
        ? record.htmlOutputDir
        : defaults.htmlOutputDir,
  }
}

function normalizeBoundedInteger(raw: unknown, fallback: number, min: number, max: number): number {
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(value)) {
    return fallback
  }

  return Math.min(Math.max(Math.trunc(value), min), max)
}
