import { describe, expect, it } from 'vitest'

import type { JobSnapshot } from '../shared/contracts.js'
import {
  countFinishedTasks,
  countRunningTasks,
  countRunningTaskPhases,
  getPrimaryTask,
  getSecondaryTasks,
  getLatestTask,
  getPollableJobIds,
  getStoppableTasks,
  mergeGroupTaskSnapshot,
  paginateTasks,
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

  it('keeps a terminal snapshot when a stale running snapshot arrives later', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', buildJob('job-1', 'cancelled'), '2026-03-31T10:00:00.000Z'),
    ]

    const next = mergeGroupTaskSnapshot(tasks, 'job-1', buildJob('job-1', 'running'))

    expect(next[0].job?.status).toBe('cancelled')
  })

  it('counts running, successful, and pollable jobs correctly', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', null, '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', buildJob('job-2', 'running'), '2026-03-31T11:00:00.000Z'),
      buildTask('group-3', 'job-3', buildJob('job-3', 'failed'), '2026-03-31T12:00:00.000Z'),
    ]

    expect(countRunningTasks(tasks)).toBe(2)
    expect(countFinishedTasks(tasks)).toBe(0)
    expect(getPollableJobIds(tasks)).toEqual(['job-2', 'job-1'])
  })

  it('replaces duplicate job ids when inserting a task', () => {
    const tasks: GroupTaskItem[] = [buildTask('group-1', 'job-1', null, '2026-03-31T10:00:00.000Z')]

    const next = upsertGroupTask(tasks, buildTask('group-1', 'job-1', buildJob('job-1', 'queued'), '2026-03-31T11:00:00.000Z'))

    expect(next).toHaveLength(1)
    expect(next[0].createdAt).toBe('2026-03-31T11:00:00.000Z')
    expect(next[0].job?.status).toBe('queued')
  })

  it('does not count cancelled tasks as completed and excludes them from stoppable jobs', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', buildJob('job-1', 'running'), '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', buildJob('job-2', 'cancelled'), '2026-03-31T11:00:00.000Z'),
    ]

    expect(countRunningTasks(tasks)).toBe(1)
    expect(countFinishedTasks(tasks)).toBe(0)
    expect(getStoppableTasks(tasks).map((task) => task.jobId)).toEqual(['job-1'])
  })

  it('paginates tasks with a clamped page range', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', null, '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', null, '2026-03-31T11:00:00.000Z'),
      buildTask('group-3', 'job-3', null, '2026-03-31T12:00:00.000Z'),
      buildTask('group-4', 'job-4', null, '2026-03-31T13:00:00.000Z'),
      buildTask('group-5', 'job-5', null, '2026-03-31T14:00:00.000Z'),
    ]

    const page = paginateTasks(tasks, 99, 2)

    expect(page.page).toBe(3)
    expect(page.totalPages).toBe(3)
    expect(page.items.map((task) => task.jobId)).toEqual(['job-1'])
  })

  it('returns one primary task and keeps the rest as secondary tasks', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-1', 'job-1', buildJob('job-1', 'success'), '2026-03-31T10:00:00.000Z'),
      buildTask('group-2', 'job-2', buildJob('job-2', 'running'), '2026-03-31T11:00:00.000Z'),
      buildTask('group-3', 'job-3', buildJob('job-3', 'cancelled'), '2026-03-31T12:00:00.000Z'),
    ]

    const primary = getPrimaryTask(tasks)
    const secondary = getSecondaryTasks(tasks, primary?.jobId)

    expect(primary?.jobId).toBe('job-2')
    expect(secondary.map((task) => task.jobId)).toEqual(['job-3', 'job-1'])
  })

  it('prefers an active non-waiting task for the primary display card', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-waiting', 'job-waiting', buildJob('job-waiting', 'running', 'waiting-slot'), '2026-03-31T12:00:00.000Z'),
      buildTask('group-active', 'job-active', buildJob('job-active', 'running', 'fetching-topics'), '2026-03-31T11:00:00.000Z'),
      buildTask('group-done', 'job-done', buildJob('job-done', 'success'), '2026-03-31T13:00:00.000Z'),
    ]

    const primary = getPrimaryTask(tasks)

    expect(primary?.jobId).toBe('job-active')
  })

  it('counts active tasks by phase for the task status summary', () => {
    const tasks: GroupTaskItem[] = [
      buildTask('group-a', 'job-a', buildJob('job-a', 'running', 'waiting-slot'), '2026-03-31T10:00:00.000Z'),
      buildTask('group-b', 'job-b', buildJob('job-b', 'running', 'fetching-topics'), '2026-03-31T11:00:00.000Z'),
      buildTask('group-c', 'job-c', buildJob('job-c', 'running', 'fetching-topics'), '2026-03-31T12:00:00.000Z'),
      buildTask('group-d', 'job-d', buildJob('job-d', 'success'), '2026-03-31T13:00:00.000Z'),
    ]

    expect(countRunningTaskPhases(tasks)).toEqual({
      'waiting-slot': 1,
      'fetching-topics': 2,
    })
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

function buildJob(jobId: string, status: JobSnapshot['status'], phase?: JobSnapshot['phase']): JobSnapshot {
  return {
    jobId,
    status,
    phase: phase ?? (status === 'queued' ? 'queued' : status === 'running' ? 'downloading' : status),
    total: 10,
    completed: status === 'running' ? 5 : 10,
    successful: status === 'failed' ? 8 : 10,
    failed: status === 'failed' ? 2 : 0,
    startedAt: '2026-03-31T10:00:00.000Z',
    outputDir: 'E:/tmp/output',
    results: [],
  }
}
