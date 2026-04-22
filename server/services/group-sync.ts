import type { AppSettings, GroupSyncMode, ImportedTopic, JobPhase } from '../../shared/contracts.js'

export type FetchTopicPage = (
  groupId: string,
  cursor?: string,
) => Promise<{
  topics: ImportedTopic[]
  nextCursor?: string
}>

export type GroupSyncService = ReturnType<typeof createGroupSyncService>

type GroupSyncRuntimeSettings = Pick<AppSettings, 'maxConcurrentGroups' | 'autoRetryCount'>

export type GroupSyncContext = {
  mode?: GroupSyncMode
  since?: string
  onPhaseChange?: (phase: Extract<JobPhase, 'waiting-slot' | 'fetching-topics'>) => void
  onDiscoveryProgress?: (progress: { pages: number; topics: number }) => void
  isCancelled?: () => boolean
}

type CreateGroupSyncServiceOptions = {
  readSettings?: () => Promise<GroupSyncRuntimeSettings>
  retryDelayMs?: number
  slotPollMs?: number
}

class CancelledSyncError extends Error {
  constructor() {
    super('任务已停止')
    this.name = 'CancelledSyncError'
  }
}

export function createGroupSyncService(fetchTopicPage: FetchTopicPage, options: CreateGroupSyncServiceOptions = {}) {
  const readSettings =
    options.readSettings ??
    (async (): Promise<GroupSyncRuntimeSettings> => ({
      maxConcurrentGroups: 2,
      autoRetryCount: 0,
    }))
  const retryDelayMs = options.retryDelayMs ?? 300
  const slotPollMs = options.slotPollMs ?? 120
  let runningCount = 0

  async function fetchAllTopics(groupId: string, context: GroupSyncContext = {}): Promise<ImportedTopic[]> {
    return withConcurrencyLimit(
      async () => {
        const settings = normalizeSettings(await readSettings())
        let lastError: unknown

        for (let attempt = 0; attempt <= settings.autoRetryCount; attempt += 1) {
          try {
            throwIfCancelled(context)
            return await fetchAllTopicsOnce(groupId, context)
          } catch (error) {
            lastError = error
            if (error instanceof CancelledSyncError || attempt >= settings.autoRetryCount) {
              throw error
            }

            if (retryDelayMs > 0) {
              await delay(retryDelayMs)
            }
          }
        }

        throw lastError instanceof Error ? lastError : new Error('抓取失败')
      },
      context,
    )
  }

  async function fetchAllTopicsOnce(groupId: string, context: GroupSyncContext): Promise<ImportedTopic[]> {
    const safetyLimit = 5000
    const topics: ImportedTopic[] = []
    const seenTopicIds = new Set<string>()
    const seenCursors = new Set<string>()
    const normalizedSince = parseComparableTime(context.since)
    let cursor: string | undefined

    context.onPhaseChange?.('fetching-topics')

    for (let page = 0; page < safetyLimit; page += 1) {
      throwIfCancelled(context)

      const pageResult = await fetchTopicPage(groupId, cursor)
      const shouldStopAfterPage = shouldStopIncrementalPaging(pageResult.topics, normalizedSince)
      let newlyDiscoveredCount = 0

      for (const topic of pageResult.topics) {
        if (seenTopicIds.has(topic.topicId)) {
          continue
        }

        if (!shouldIncludeTopic(topic, normalizedSince, context.mode ?? 'full')) {
          continue
        }

        seenTopicIds.add(topic.topicId)
        topics.push(topic)
        newlyDiscoveredCount += 1
      }

      context.onDiscoveryProgress?.({
        pages: page + 1,
        topics: topics.length,
      })

      if (shouldStopAfterPage) {
        return topics
      }

      if (pageResult.topics.length > 0 && newlyDiscoveredCount === 0) {
        return topics
      }

      const nextCursor = pageResult.nextCursor?.trim() || undefined
      if (!nextCursor || seenCursors.has(nextCursor)) {
        return topics
      }

      seenCursors.add(nextCursor)
      cursor = nextCursor
    }

    throw new Error('分页超过安全上限，已停止抓取')
  }

  async function withConcurrencyLimit<T>(task: () => Promise<T>, context: GroupSyncContext): Promise<T> {
    await acquireSlot(context)

    try {
      return await task()
    } finally {
      releaseSlot()
    }
  }

  async function acquireSlot(context: GroupSyncContext): Promise<void> {
    while (true) {
      throwIfCancelled(context)

      const settings = normalizeSettings(await readSettings())
      if (runningCount < settings.maxConcurrentGroups) {
        runningCount += 1
        return
      }

      context.onPhaseChange?.('waiting-slot')
      await delay(slotPollMs)
    }
  }

  function releaseSlot() {
    runningCount = Math.max(0, runningCount - 1)
  }

  return {
    fetchAllTopics,
  }
}

function normalizeSettings(settings: GroupSyncRuntimeSettings): GroupSyncRuntimeSettings {
  return {
    maxConcurrentGroups: clampInteger(settings.maxConcurrentGroups, 2, 1, 6),
    autoRetryCount: clampInteger(settings.autoRetryCount, 0, 0, 5),
  }
}

function clampInteger(raw: unknown, fallback: number, min: number, max: number): number {
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(value)) {
    return fallback
  }

  return Math.min(Math.max(Math.trunc(value), min), max)
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function throwIfCancelled(context: GroupSyncContext) {
  if (context.isCancelled?.()) {
    throw new CancelledSyncError()
  }
}

function shouldIncludeTopic(topic: ImportedTopic, normalizedSince: number | null, mode: GroupSyncMode): boolean {
  if (mode !== 'incremental' || normalizedSince === null) {
    return true
  }

  const topicTime = parseTopicTime(topic)
  if (topicTime === null) {
    return true
  }

  return topicTime > normalizedSince
}

function shouldStopIncrementalPaging(topics: ImportedTopic[], normalizedSince: number | null): boolean {
  if (normalizedSince === null || topics.length === 0) {
    return false
  }

  return topics.every((topic) => {
    const topicTime = parseTopicTime(topic)
    return topicTime !== null && topicTime <= normalizedSince
  })
}

function parseTopicTime(topic: ImportedTopic): number | null {
  return parseComparableTime(topic.createTimeHint ?? topic.prefetchedTopic?.create_time)
}

function parseComparableTime(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? null : parsed
  }

  return null
}
