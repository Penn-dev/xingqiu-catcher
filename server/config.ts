import fs from 'node:fs'
import path from 'node:path'

import type { AppSettings } from '../shared/contracts.js'
import { readAppSettingsSync } from './services/app-settings.js'
import type { RuntimeCredentialsStore } from './services/runtime-credentials.js'

export type RuntimeConfig = {
  port: number
  outputDir: string
  runtimeCredentialsPath?: string
  appSettingsPath?: string
  appSettings?: AppSettings
  zsxq: {
    accessToken?: string
    sessionId?: string
    groupId?: string
    groupName?: string
    groupDescription?: string
    apiBaseUrl: string
    requestDelayMs: number
    concurrency: number
  }
}

const REQUIRED_ENV = ['ZSXQ_ACCESS_TOKEN', 'ZSXQ_GROUP_ID'] as const

export function readConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const rawPort = Number(env.PORT ?? '8787')
  const outputDir = path.resolve(env.OUTPUT_DIR ?? path.join(process.cwd(), 'output'))
  const appSettingsPath = path.resolve(env.APP_SETTINGS_PATH ?? path.join(process.cwd(), '.local', 'app-settings.json'))
  const appSettingsDefaults = buildDefaultAppSettings(env, outputDir)
  const appSettings = readAppSettingsSync(appSettingsPath, appSettingsDefaults)
  const rawDelay = Number(env.ZSXQ_REQUEST_DELAY_MS ?? '450')
  const rawConcurrency = Number(env.ZSXQ_CONCURRENCY ?? '2')
  const runtimeCredentialsPath = path.resolve(env.RUNTIME_CREDENTIALS_PATH ?? path.join(process.cwd(), '.local', 'credentials.json'))
  const runtimeCredentials = readRuntimeCredentialsSync(runtimeCredentialsPath)

  return {
    port: Number.isFinite(rawPort) ? rawPort : 8787,
    outputDir,
    runtimeCredentialsPath,
    appSettingsPath,
    appSettings,
    zsxq: {
      accessToken: runtimeCredentials.zsxq?.accessToken ?? env.ZSXQ_ACCESS_TOKEN,
      sessionId: runtimeCredentials.zsxq?.sessionId ?? env.ZSXQ_SESSION_ID,
      groupId: env.ZSXQ_GROUP_ID,
      groupName: env.ZSXQ_GROUP_NAME,
      groupDescription: env.ZSXQ_GROUP_DESCRIPTION,
      apiBaseUrl: env.ZSXQ_API_BASE_URL ?? 'https://api.zsxq.com/v2',
      requestDelayMs: Number.isFinite(rawDelay) ? Math.max(rawDelay, 0) : 450,
      concurrency: Number.isFinite(rawConcurrency) ? Math.min(Math.max(rawConcurrency, 1), 4) : 2,
    },
  }
}

function readRuntimeCredentialsSync(filePath: string): RuntimeCredentialsStore {
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw) as RuntimeCredentialsStore
    return {
      zsxq: parsed?.zsxq ?? null,
    }
  } catch {
    return { zsxq: null }
  }
}

export function getMissingEnv(config: RuntimeConfig): string[] {
  return REQUIRED_ENV.filter((name) => {
    switch (name) {
      case 'ZSXQ_ACCESS_TOKEN':
        return !config.zsxq.accessToken
      case 'ZSXQ_GROUP_ID':
        return !config.zsxq.groupId
      default:
        return true
    }
  })
}

export function assertAuthReady(config: RuntimeConfig): void {
  const missing = getMissingEnv(config)
  if (missing.length > 0) {
    throw new Error(`Missing environment variables: ${missing.join(', ')}`)
  }
}

function buildDefaultAppSettings(env: NodeJS.ProcessEnv, outputDir: string): AppSettings {
  return {
    preserveLogin: parseBoolean(env.APP_PRESERVE_LOGIN, true),
    maxConcurrentGroups: clampInteger(env.APP_MAX_CONCURRENT_GROUPS, 2, 1, 6),
    autoRetryCount: clampInteger(env.APP_AUTO_RETRY_COUNT, 2, 0, 5),
    markdownOutputDir: path.resolve(env.MARKDOWN_OUTPUT_DIR ?? outputDir),
    htmlOutputDir: path.resolve(env.HTML_OUTPUT_DIR ?? outputDir),
  }
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) {
    return fallback
  }

  const normalized = raw.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true
  }

  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false
  }

  return fallback
}

function clampInteger(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw ?? fallback)
  if (!Number.isFinite(value)) {
    return fallback
  }

  return Math.min(Math.max(Math.trunc(value), min), max)
}
