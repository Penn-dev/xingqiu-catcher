import type { GroupStatusCard, GroupSyncMode, JobPhase } from '../shared/contracts.js'

export type BatchConfirmMode = 'pending' | 'updatable' | 'visible'

export function resolveSyncMode(card: GroupStatusCard): { mode: GroupSyncMode; since?: string } {
  if (card.state === '可更新' && card.localLatestTime) {
    return {
      mode: 'incremental',
      since: card.localLatestTime,
    }
  }

  return {
    mode: 'full',
  }
}

export function buildBatchConfirmMessage(mode: BatchConfirmMode, count: number): string {
  if (mode === 'pending') {
    return `即将启动 ${count} 个“未下载”星球任务，确认继续吗？`
  }

  if (mode === 'updatable') {
    return `即将启动 ${count} 个“可更新”星球任务，确认继续吗？`
  }

  return `即将启动当前列表中的 ${count} 个星球任务，确认继续吗？`
}

export function formatJobPhase(phase: JobPhase): string {
  switch (phase) {
    case 'queued':
      return '等待开始'
    case 'waiting-slot':
      return '等待并发槽位'
    case 'checking-local':
      return '检查本地状态'
    case 'fetching-topics':
      return '获取帖子列表'
    case 'downloading':
      return '下载正文'
    case 'writing-output':
      return '生成导出文件'
    case 'success':
      return '已完成'
    case 'failed':
      return '已失败'
    case 'cancelled':
      return '已停止'
    default:
      return '处理中'
  }
}
