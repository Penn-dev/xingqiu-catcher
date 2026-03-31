import type { RuntimeZsxqCredentials, RuntimeCredentialsStore } from './runtime-credentials.js'
import { loadRuntimeCredentials } from './runtime-credentials.js'

type BrowserAdapter = {
  openGroupPage: (credentials: RuntimeZsxqCredentials, groupId: string) => Promise<void>
}

type CreatePageFallbackServiceOptions = {
  credentialsFilePath?: string
  loadCredentials?: () => Promise<RuntimeCredentialsStore>
  browserAdapter?: BrowserAdapter
}

export type PageFallbackService = ReturnType<typeof createPageFallbackService>

export function createPageFallbackService(options: CreatePageFallbackServiceOptions) {
  const loadCredentials =
    options.loadCredentials ??
    (async () => {
      if (!options.credentialsFilePath) {
        return { zsxq: null }
      }

      return loadRuntimeCredentials(options.credentialsFilePath)
    })
  const browserAdapter = options.browserAdapter ?? createPlaywrightGroupBrowserAdapter()

  async function openGroupPage(groupId: string): Promise<void> {
    const runtime = await loadCredentials()
    if (!runtime.zsxq?.accessToken) {
      throw new Error('当前没有可用的登录态，请先完成知识星球登录同步。')
    }

    await browserAdapter.openGroupPage(runtime.zsxq, groupId)
  }

  return {
    openGroupPage,
  }
}

function createPlaywrightGroupBrowserAdapter(): BrowserAdapter {
  return {
    async openGroupPage(credentials, groupId) {
      const playwrightModule = (await new Function('return import("playwright")')()) as {
        chromium: {
          launch: (options: Record<string, unknown>) => Promise<{
            newContext: (options?: Record<string, unknown>) => Promise<{
              addCookies: (cookies: Array<Record<string, unknown>>) => Promise<void>
              newPage: () => Promise<{
                goto: (url: string, options?: Record<string, unknown>) => Promise<void>
              }>
            }>
          }>
        }
      }

      const browser = await launchBrowser(playwrightModule.chromium)
      const context = await browser.newContext()
      await context.addCookies(buildCookies(credentials))
      const page = await context.newPage()
      await page.goto(`https://wx.zsxq.com/group/${groupId}`, { waitUntil: 'domcontentloaded' })
    },
  }
}

function buildCookies(credentials: RuntimeZsxqCredentials) {
  const cookies: Array<Record<string, unknown>> = [
    {
      name: 'zsxq_access_token',
      value: credentials.accessToken,
      domain: 'wx.zsxq.com',
      path: '/',
      httpOnly: false,
      secure: true,
      sameSite: 'Lax',
    },
    {
      name: 'zsxq_access_token',
      value: credentials.accessToken,
      domain: 't.zsxq.com',
      path: '/',
      httpOnly: false,
      secure: true,
      sameSite: 'Lax',
    },
  ]

  if (credentials.sessionId) {
    cookies.push(
      {
        name: 'zsxqsessionid',
        value: credentials.sessionId,
        domain: 'wx.zsxq.com',
        path: '/',
        httpOnly: false,
        secure: true,
        sameSite: 'Lax',
      },
      {
        name: 'zsxqsessionid',
        value: credentials.sessionId,
        domain: 't.zsxq.com',
        path: '/',
        httpOnly: false,
        secure: true,
        sameSite: 'Lax',
      },
    )
  }

  return cookies
}

async function launchBrowser(chromium: {
  launch: (options: Record<string, unknown>) => Promise<{
    newContext: (options?: Record<string, unknown>) => Promise<{
      addCookies: (cookies: Array<Record<string, unknown>>) => Promise<void>
      newPage: () => Promise<{
        goto: (url: string, options?: Record<string, unknown>) => Promise<void>
      }>
    }>
  }>
}) {
  try {
    return await chromium.launch({ headless: false, channel: 'msedge' })
  } catch {
    return chromium.launch({ headless: false })
  }
}
