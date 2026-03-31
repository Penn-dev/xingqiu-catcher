import { randomUUID } from 'node:crypto'

import type { AuthSessionResponse, AuthStatusResponse } from '../../shared/contracts.js'
import { loadRuntimeCredentials, saveRuntimeCredentials, type RuntimeZsxqCredentials } from './runtime-credentials.js'

type BrowserLoginResult = {
  accessToken: string
  sessionId?: string
}

type BrowserAdapter = {
  runLoginFlow: () => Promise<BrowserLoginResult>
}

type LoginSyncServiceOptions = {
  credentialsFilePath: string
  browserAdapter?: BrowserAdapter
  onCredentialsSynced?: (credentials: RuntimeZsxqCredentials) => void
}

export type LoginSyncService = ReturnType<typeof createLoginSyncService>

export function createLoginSyncService(options: LoginSyncServiceOptions) {
  const browserAdapter = options.browserAdapter ?? createPlaywrightBrowserAdapter()
  const sessions = new Map<string, AuthSessionResponse>()

  function createSession(): AuthSessionResponse {
    const now = new Date().toISOString()
    const session: AuthSessionResponse = {
      sessionId: randomUUID(),
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    }

    sessions.set(session.sessionId, session)
    return session
  }

  function getSession(sessionId: string): AuthSessionResponse | null {
    return sessions.get(sessionId) ?? null
  }

  async function getAuthStatus(): Promise<AuthStatusResponse> {
    const runtime = await loadRuntimeCredentials(options.credentialsFilePath)

    return {
      loggedIn: Boolean(runtime.zsxq?.accessToken),
      sessionAvailable: Boolean(runtime.zsxq?.sessionId),
      updatedAt: runtime.zsxq?.updatedAt,
      source: runtime.zsxq?.source,
    }
  }

  async function launchSession(sessionId: string): Promise<void> {
    const session = sessions.get(sessionId)
    if (!session) {
      throw new Error('Auth session not found.')
    }

    session.status = 'running'
    session.updatedAt = new Date().toISOString()

    try {
      const result = await browserAdapter.runLoginFlow()
      const persisted: RuntimeZsxqCredentials = {
        accessToken: result.accessToken,
        sessionId: result.sessionId,
        updatedAt: new Date().toISOString(),
        source: 'playwright-sync',
      }

      await saveRuntimeCredentials(options.credentialsFilePath, { zsxq: persisted })
      options.onCredentialsSynced?.(persisted)

      session.status = 'success'
      session.updatedAt = persisted.updatedAt
    } catch (error) {
      session.status = 'failed'
      session.error = error instanceof Error ? error.message : 'Login sync failed.'
      session.updatedAt = new Date().toISOString()
    }
  }

  return {
    createSession,
    getSession,
    getAuthStatus,
    launchSession,
  }
}

function createPlaywrightBrowserAdapter(): BrowserAdapter {
  return {
    async runLoginFlow(): Promise<BrowserLoginResult> {
      const playwrightModule = (await new Function('return import("playwright")')()) as {
        chromium: {
          launch: (options: Record<string, unknown>) => Promise<{
            newContext: () => Promise<{
              newPage: () => Promise<{
                goto: (url: string, options?: Record<string, unknown>) => Promise<void>
                waitForTimeout: (ms: number) => Promise<void>
              }>
              cookies: (urls?: string[]) => Promise<Array<{ name: string; value: string }>>
              close: () => Promise<void>
            }>
            close: () => Promise<void>
          }>
        }
      }

      const browser = await launchBrowser(playwrightModule.chromium)
      const context = await browser.newContext()
      const page = await context.newPage()

      await page.goto('https://wx.zsxq.com', { waitUntil: 'domcontentloaded' })

      const deadline = Date.now() + 10 * 60 * 1000
      while (Date.now() < deadline) {
        const cookies = await context.cookies(['https://wx.zsxq.com', 'https://t.zsxq.com', 'https://api.zsxq.com'])
        const accessToken = cookies.find((cookie) => cookie.name === 'zsxq_access_token')?.value
        const sessionId = cookies.find((cookie) => cookie.name === 'zsxqsessionid')?.value

        if (accessToken) {
          await context.close()
          await browser.close()
          return {
            accessToken,
            sessionId,
          }
        }

        await page.waitForTimeout(1000)
      }

      await context.close()
      await browser.close()
      throw new Error('10 分钟内未检测到知识星球登录结果，请确认已完成登录。')
    },
  }
}

async function launchBrowser(chromium: {
  launch: (options: Record<string, unknown>) => Promise<{
    newContext: () => Promise<{
      newPage: () => Promise<{
        goto: (url: string, options?: Record<string, unknown>) => Promise<void>
        waitForTimeout: (ms: number) => Promise<void>
      }>
      cookies: (urls?: string[]) => Promise<Array<{ name: string; value: string }>>
      close: () => Promise<void>
    }>
    close: () => Promise<void>
  }>
}) {
  try {
    return await chromium.launch({ headless: false, channel: 'msedge' })
  } catch {
    return chromium.launch({ headless: false })
  }
}
