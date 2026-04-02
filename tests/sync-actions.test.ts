import { describe, expect, it } from 'vitest'

import type { GroupStatusCard } from '../shared/contracts.js'
import { buildBatchConfirmMessage, formatJobPhase, resolveSyncMode } from '../src/sync-actions.js'

describe('sync action helpers', () => {
  it('uses incremental mode for updatable cards with a local latest time', () => {
    const card = buildCard({
      state: '可更新',
      localLatestTime: '2026-04-01T10:00:00.000Z',
    })

    expect(resolveSyncMode(card)).toEqual({
      mode: 'incremental',
      since: '2026-04-01T10:00:00.000Z',
    })
  })

  it('falls back to full sync when incremental prerequisites are missing', () => {
    expect(resolveSyncMode(buildCard({ state: '未下载' }))).toEqual({ mode: 'full' })
    expect(resolveSyncMode(buildCard({ state: '可更新' }))).toEqual({ mode: 'full' })
  })

  it('builds chinese batch confirmation messages', () => {
    expect(buildBatchConfirmMessage('updatable', 3)).toContain('3')
    expect(buildBatchConfirmMessage('updatable', 3)).toContain('待抓取/可更新')
    expect(buildBatchConfirmMessage('visible', 5)).toContain('当前列表')
  })

  it('formats job phases for the task board', () => {
    expect(formatJobPhase('waiting-slot')).toBe('等待并发槽位')
    expect(formatJobPhase('fetching-topics')).toBe('获取帖子列表')
    expect(formatJobPhase('cancelled')).toBe('已停止')
  })
})

function buildCard(overrides: Partial<GroupStatusCard>): GroupStatusCard {
  return {
    groupId: 'group-1',
    name: 'Group 1',
    description: '',
    membership: 'joined',
    localTopicCount: 0,
    state: '未下载',
    ...overrides,
  }
}

