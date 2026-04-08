import { describe, expect, it } from 'vitest'

import type { GroupStatusCard } from '../shared/contracts.js'
import { buildBatchConfirmMessage, formatJobPhase, resolveSyncMode } from '../src/sync-actions.js'

describe('sync action helpers', () => {
  it('对可更新且有本地时间的星球使用增量模式', () => {
    const card = buildCard({
      state: '可更新',
      localLatestTime: '2026-04-01T10:00:00.000Z',
    })

    expect(resolveSyncMode(card)).toEqual({
      mode: 'incremental',
      since: '2026-04-01T10:00:00.000Z',
    })
  })

  it('缺少增量前提时回退到全量模式', () => {
    expect(resolveSyncMode(buildCard({ state: '未下载' }))).toEqual({ mode: 'full' })
    expect(resolveSyncMode(buildCard({ state: '可更新' }))).toEqual({ mode: 'full' })
  })

  it('生成中文批量确认文案', () => {
    expect(buildBatchConfirmMessage('pending', 3)).toContain('未下载')
    expect(buildBatchConfirmMessage('pending', 3)).toContain('3')
    expect(buildBatchConfirmMessage('updatable', 2)).toContain('可更新')
    expect(buildBatchConfirmMessage('visible', 5)).toContain('当前列表')
  })

  it('为任务面板输出中文阶段文案', () => {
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
