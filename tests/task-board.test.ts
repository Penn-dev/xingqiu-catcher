import { describe, expect, it } from 'vitest'

import type { JobSnapshot } from '../shared/contracts.js'
import {
  countFinishedTasks,
  countRunningTasks,
  getLatestTask,
  getPollableJobIds,
  getStoppableTasks,
  mergeGroupTaskSnapshot,
  upsertGroupTask,
  type GroupTaskItem,
} from '../src/task-board.js'

describe('task board helpers', () => {
  it('keeps pending tasks ahead of finished tasks', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', null, '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', buildJob('job-2', 'success'), '2026-03-31T11:00:00.000Z'),
    ]

    const latest = getLatestTask(tasks)

    expect(latest?.jobId).toBe('job-1')
  })

  it('updates matching snapshots without dropping other tasks', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', null, '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', null, '2026-03-31T11:00:00.000Z'),
    ]

    const next = mergeGroupTaskSnapshot(tasks, 'job-1', buildJob('job-1', 'success'))

    expect(next).toHaveLength(2)
    expect(next.find((task) => task.jobId === 'job-1')?.job?.status).toBe('success')
  })

  it('counts running, finished, and pollable jobs correctly', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', null, '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', buildJob('job-2', 'running'), '2026-03-31T11:00:00.000Z'),
      buildTask('group-3', 'job-3', buildJob('job-3', 'failed'), '2026-03-31T12:00:00.000Z'),
    ]

    expect(countRunningTasks(tasks)).toBe(2)
    expect(countFinishedTasks(tasks)).toBe(1)
    expect(getPollableJobIds(tasks)).toEqual(['job-2', 'job-1'])
  })

  it('replaces duplicate job ids when inserting a task', () => {
    const tasks: GroupTaskItem[] = [buildTask('group-1', 'job-1', null, '2026-03-31T10:00:00.000Z')]

    const next = upsertGroupTask(tasks, buildTask('group-1', 'job-1', buildJob('job-1', 'queued'), '2026-03-31T11:00:00.000Z'))

    expect(next).toHaveLength(1)
    expect(next[0].createdAt).toBe('2026-03-31T11:00:00.000Z')
    expect(next[0].job?.status).toBe('queued')
  })

  it('treats cancelled tasks as finished and excludes them from stoppable jobs', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', buildJob('job-1', 'running'), '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', buildJob('job-2', 'cancelled'), '2026-03-31T11:00:00.000Z'),
    ]

    expect(countRunningTasks(tasks)).toBe(1)
    expect(countFinishedTasks(tasks)).toBe(1)
    expect(getStoppableTasks(tasks).map((task) => task.jobId)).toEqual(['job-1'])
  })
})

function buildTask(groupId: string, jobId: string, job: JobSnapshot | null, createdAt: string): GroupTaskItem {
  return {
    groupId,
    groupName: groupId,
    jobId,
    job,
    createdAt,
  }
}

function buildJob(jobId: string, status: JobSnapshot['status']): JobSnapshot {
  return {
    jobId,
    status,
    phase: status === 'queued' ? 'queued' : status === 'running' ? 'downloading' : status,
    total: 10,
    completed: status === 'running' ? 5 : 10,
    successful: status === 'failed' ? 8 : 10,
    failed: status === 'failed' ? 2 : 0,
    startedAt: '2026-03-31T10:00:00.000Z',
    outputDir: 'E:/tmp/output',
    results: [],
  }
}
