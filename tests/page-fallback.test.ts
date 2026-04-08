import { describe, expect, it, vi } from 'vitest'

import { createPageFallbackService } from '../server/services/page-fallback.js'

describe('page fallback service', () => {
  it('用系统默认浏览器打开指定星球页面', async () => {
    const adapter = {
      openGroupPage: vi.fn().mockResolvedValue(undefined),
    }

    const service = createPageFallbackService({
      credentialsFilePath: 'C:/tmp/credentials.json',
      loadCredentials: async () => ({
        zsxq: {
          accessToken: 'token',
          sessionId: 'session',
          updatedAt: '2026-03-31T17:00:00.000Z',
          source: 'playwright-sync',
        },
      }),
      browserAdapter: adapter,
    })

    await service.openGroupPage('48884222841448')

    expect(adapter.openGroupPage).toHaveBeenCalledWith('https://wx.zsxq.com/group/48884222841448')
  })

  it('没有运行态凭证时抛出中文错误', async () => {
    const service = createPageFallbackService({
      credentialsFilePath: 'C:/tmp/credentials.json',
      loadCredentials: async () => ({ zsxq: null }),
      browserAdapter: {
        openGroupPage: vi.fn(),
      },
    })

    await expect(service.openGroupPage('48884222841448')).rejects.toThrow('当前没有可用的登录态')
  })
})
