import type { JobSnapshot } from '../shared/contracts.js'

export type GroupTaskItem = {
  groupId: string
  groupName: string
  jobId: string
  job: JobSnapshot | null
  createdAt: string
}

const ACTIVE_JOB_STATUSES: JobSnapshot['status'][] = ['queued', 'running']

export function upsertGroupTask(tasks: GroupTaskItem[], nextTask: GroupTaskItem): GroupTaskItem[] {
  const remaining = tasks.filter((task) => task.jobId !== nextTask.jobId)
  return sortTasks([nextTask, ...remaining])
}

export function mergeGroupTaskSnapshot(tasks: GroupTaskItem[], jobId: string, snapshot: JobSnapshot): GroupTaskItem[] {
  return sortTasks(
    tasks.map((task) =>
      task.jobId === jobId
        ? {
            ...task,
            job: pickNewerSnapshot(task.job, snapshot),
          }
        : task,
    ),
  )
}

export function getLatestTask(tasks: GroupTaskItem[]): GroupTaskItem | null {
  return sortTasks(tasks)[0] ?? null
}

export function countRunningTasks(tasks: GroupTaskItem[]): number {
  return tasks.filter((task) => !task.job || ACTIVE_JOB_STATUSES.includes(task.job.status)).length
}

export function countRunningTaskPhases(tasks: GroupTaskItem[]): Partial<Record<JobSnapshot['phase'], number>> {
  return tasks.reduce<Partial<Record<JobSnapshot['phase'], number>>>((summary, task) => {
    if (task.job && !ACTIVE_JOB_STATUSES.includes(task.job.status)) {
      return summary
    }

    const phase = task.job?.phase ?? 'queued'
    summary[phase] = (summary[phase] ?? 0) + 1
    return summary
  }, {})
}

export function countFinishedTasks(tasks: GroupTaskItem[]): number {
  return tasks.filter((task) => task.job?.status === 'success').length
}

export function getPollableJobIds(tasks: GroupTaskItem[]): string[] {
  return sortTasks(tasks)
    .filter((task) => !task.job || ACTIVE_JOB_STATUSES.includes(task.job.status))
    .map((task) => task.jobId)
}

export function getStoppableTasks(tasks: GroupTaskItem[]): GroupTaskItem[] {
  return sortTasks(tasks).filter((task) => !task.job || ACTIVE_JOB_STATUSES.includes(task.job.status))
}

export function paginateTasks(tasks: GroupTaskItem[], page: number, pageSize: number) {
  const sorted = sortTasks(tasks)
  const normalizedPageSize = Math.max(1, pageSize)
  const totalPages = Math.max(1, Math.ceil(sorted.length / normalizedPageSize))
  const safePage = Math.min(Math.max(page, 1), totalPages)
  const startIndex = (safePage - 1) * normalizedPageSize

  return {
    page: safePage,
    pageSize: normalizedPageSize,
    total: sorted.length,
    totalPages,
    items: sorted.slice(startIndex, startIndex + normalizedPageSize),
  }
}

export function getPrimaryTask(tasks: GroupTaskItem[]): GroupTaskItem | null {
  const activeTasks = sortTasks(tasks).filter((task) => !task.job || ACTIVE_JOB_STATUSES.includes(task.job.status))
  const nonWaitingTask = activeTasks.find((task) => task.job?.phase !== 'waiting-slot')
  return nonWaitingTask ?? activeTasks[0] ?? null
}

export function getSecondaryTasks(tasks: GroupTaskItem[], primaryJobId?: string): GroupTaskItem[] {
  return sortTasks(tasks).filter((task) => task.jobId !== primaryJobId)
}

function sortTasks(tasks: GroupTaskItem[]): GroupTaskItem[] {
  return [...tasks].sort((left, right) => {
    const leftPending = !left.job || ACTIVE_JOB_STATUSES.includes(left.job.status)
    const rightPending = !right.job || ACTIVE_JOB_STATUSES.includes(right.job.status)

    if (leftPending !== rightPending) {
      return leftPending ? -1 : 1
    }

    const rightTime = Date.parse(right.createdAt)
    const leftTime = Date.parse(left.createdAt)
    return rightTime - leftTime
  })
}

function pickNewerSnapshot(current: JobSnapshot | null, incoming: JobSnapshot): JobSnapshot {
  if (!current) {
    return incoming
  }

  if (isTerminalStatus(current.status) && !isTerminalStatus(incoming.status)) {
    return current
  }

  if (isTerminalStatus(current.status) && isTerminalStatus(incoming.status)) {
    const currentEndedAt = current.endedAt ? Date.parse(current.endedAt) : Number.NEGATIVE_INFINITY
    const incomingEndedAt = incoming.endedAt ? Date.parse(incoming.endedAt) : Number.NEGATIVE_INFINITY
    return incomingEndedAt >= currentEndedAt ? incoming : current
  }

  return incoming
}

function isTerminalStatus(status: JobSnapshot['status']) {
  return status === 'success' || status === 'failed' || status === 'cancelled'
}
