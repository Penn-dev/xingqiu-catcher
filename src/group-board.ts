import type { GroupStatusCard } from '../shared/contracts.js'
import type { GroupTaskItem } from './task-board.js'

export type GroupBatchMode = 'pending' | 'updatable' | 'visible'

export function getBatchSyncTargets(
  cards: GroupStatusCard[],
  tasks: GroupTaskItem[],
  syncingGroupIds: string[],
  mode: GroupBatchMode,
): GroupStatusCard[] {
  const busyGroupIds = new Set<string>([
    ...syncingGroupIds,
    ...tasks
      .filter((task) => !task.job || ['queued', 'running'].includes(task.job.status))
      .map((task) => task.groupId),
  ])

  return cards.filter((card) => {
    if (busyGroupIds.has(card.groupId)) {
      return false
    }

    if (mode === 'visible') {
      return true
    }

    if (mode === 'pending') {
      return card.state === '未下载'
    }

    return card.state === '可更新'
  })
}

export function countGroupsByState(cards: GroupStatusCard[]) {
  return {
    total: cards.length,
    pending: cards.filter((card) => card.state === '未下载').length,
    updatable: cards.filter((card) => card.state === '可更新').length,
    latest: cards.filter((card) => card.state === '已最新').length,
  }
}
