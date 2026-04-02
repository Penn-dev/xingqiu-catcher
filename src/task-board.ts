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
            job: snapshot,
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

export function countFinishedTasks(tasks: GroupTaskItem[]): number {
  return tasks.filter((task) => Boolean(task.job) && !ACTIVE_JOB_STATUSES.includes(task.job!.status)).length
}

export function getPollableJobIds(tasks: GroupTaskItem[]): string[] {
  return sortTasks(tasks)
    .filter((task) => !task.job || ACTIVE_JOB_STATUSES.includes(task.job.status))
    .map((task) => task.jobId)
}

export function getStoppableTasks(tasks: GroupTaskItem[]): GroupTaskItem[] {
  return sortTasks(tasks).filter((task) => !task.job || ACTIVE_JOB_STATUSES.includes(task.job.status))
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
