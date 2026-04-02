import { describe, expect, it } from 'vitest'

import type { GroupStatusCard } from '../shared/contracts.js'
import { countGroupsByState, getBatchSyncTargets } from '../src/group-board.js'
import type { GroupTaskItem } from '../src/task-board.js'

describe('group board helpers', () => {
  it('returns only not-downloaded and updatable cards in updatable mode', () => {
    const cards = [
      buildCard('1', '未下载'),
      buildCard('2', '可更新'),
      buildCard('3', '已下载'),
      buildCard('4', '已最新'),
    ]

    expect(getBatchSyncTargets(cards, [], [], 'updatable').map((card) => card.groupId)).toEqual(['1', '2'])
  })

  it('skips groups already syncing or still running', () => {
    const cards = [buildCard('1', '未下载'), buildCard('2', '可更新'), buildCard('3', '可更新')]
    const tasks: GroupTaskItem[] = [
      {
        groupId: '2',
        groupName: '2',
        jobId: 'job-2',
        createdAt: '2026-03-31T10:00:00.000Z',
        job: {
          jobId: 'job-2',
          status: 'running',
          phase: 'downloading',
          total: 10,
          completed: 5,
          successful: 5,
          failed: 0,
          startedAt: '2026-03-31T10:00:00.000Z',
          outputDir: 'E:/tmp/output',
          results: [],
        },
      },
    ]

    expect(getBatchSyncTargets(cards, tasks, ['3'], 'visible').map((card) => card.groupId)).toEqual(['1'])
  })

  it('counts groups by local state for summary chips', () => {
    const summary = countGroupsByState([
      buildCard('1', '未下载'),
      buildCard('2', '可更新'),
      buildCard('3', '已最新'),
      buildCard('4', '已最新'),
    ])

    expect(summary).toEqual({
      total: 4,
      pending: 1,
      updatable: 1,
      latest: 2,
    })
  })
})

function buildCard(groupId: string, state: GroupStatusCard['state']): GroupStatusCard {
  return {
    groupId,
    name: groupId,
    description: '',
    membership: 'joined',
    localTopicCount: 0,
    remoteTopicCount: 0,
    state,
  }
}
