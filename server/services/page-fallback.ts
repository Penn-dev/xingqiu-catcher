import { exec } from 'node:child_process'
import { promisify } from 'node:util'

import { loadRuntimeCredentials } from './runtime-credentials.js'

type BrowserAdapter = {
  openGroupPage: (url: string) => Promise<void>
}

type CreatePageFallbackServiceOptions = {
  credentialsFilePath?: string
  loadCredentials?: typeof loadRuntimeCredentials
  browserAdapter?: BrowserAdapter
}

export type PageFallbackService = ReturnType<typeof createPageFallbackService>

const openExec = promisify(exec)

export function createPageFallbackService(options: CreatePageFallbackServiceOptions) {
  const loadCredentials =
    options.loadCredentials ??
    (async (filePath: string) => {
      if (!filePath) {
        return { zsxq: null }
      }

      return loadRuntimeCredentials(filePath)
    })
  const browserAdapter = options.browserAdapter ?? createSystemBrowserAdapter()

  async function openGroupPage(groupId: string): Promise<void> {
    const runtime = options.credentialsFilePath ? await loadCredentials(options.credentialsFilePath) : { zsxq: null }
    if (!runtime.zsxq?.accessToken) {
      throw new Error('当前没有可用的登录态，请先完成知识星球登录同步。')
    }

    await browserAdapter.openGroupPage(`https://wx.zsxq.com/group/${groupId}`)
  }

  return {
    openGroupPage,
  }
}

function createSystemBrowserAdapter(): BrowserAdapter {
  return {
    async openGroupPage(url) {
      const quoted = `"${url}"`

      if (process.platform === 'win32') {
        await openExec(`start "" ${quoted}`, { shell: 'cmd.exe' })
        return
      }

      if (process.platform === 'darwin') {
        await openExec(`open ${quoted}`)
        return
      }

      await openExec(`xdg-open ${quoted}`)
    },
  }
}
