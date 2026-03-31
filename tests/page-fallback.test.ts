import { describe, expect, it, vi } from 'vitest'

import { createPageFallbackService } from '../server/services/page-fallback.js'

describe('page fallback service', () => {
  it('opens the requested group page with current credentials', async () => {
    const adapter = {
      openGroupPage: vi.fn().mockResolvedValue(undefined),
    }

    const service = createPageFallbackService({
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

    expect(adapter.openGroupPage).toHaveBeenCalledWith(
      {
        accessToken: 'token',
        sessionId: 'session',
        updatedAt: '2026-03-31T17:00:00.000Z',
        source: 'playwright-sync',
      },
      '48884222841448',
    )
  })

  it('throws a Chinese error when runtime credentials are unavailable', async () => {
    const service = createPageFallbackService({
      loadCredentials: async () => ({ zsxq: null }),
      browserAdapter: {
        openGroupPage: vi.fn(),
      },
    })

    await expect(service.openGroupPage('48884222841448')).rejects.toThrow('当前没有可用的登录态')
  })
})
