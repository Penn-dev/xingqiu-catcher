import type { AppSettings, ImportedTopic } from '../../shared/contracts.js'

export type FetchTopicPage = (
  groupId: string,
  cursor?: string,
) => Promise<{
  topics: ImportedTopic[]
  nextCursor?: string
}>
export type GroupSyncService = ReturnType<typeof createGroupSyncService>

type GroupSyncRuntimeSettings = Pick<AppSettings, 'maxConcurrentGroups' | 'autoRetryCount'>

type CreateGroupSyncServiceOptions = {
  readSettings?: () => Promise<GroupSyncRuntimeSettings>
  retryDelayMs?: number
}

export function createGroupSyncService(fetchTopicPage: FetchTopicPage, options: CreateGroupSyncServiceOptions = {}) {
  const readSettings =
    options.readSettings ??
    (async (): Promise<GroupSyncRuntimeSettings> => ({
      maxConcurrentGroups: 2,
      autoRetryCount: 0,
    }))
  const retryDelayMs = options.retryDelayMs ?? 300

  let runningCount = 0
  const waiters: Array<() => void> = []

  async function fetchAllTopics(groupId: string): Promise<ImportedTopic[]> {
    return withConcurrencyLimit(async () => {
      const settings = normalizeSettings(await readSettings())
      let lastError: unknown

      for (let attempt = 0; attempt <= settings.autoRetryCount; attempt += 1) {
        try {
          return await fetchAllTopicsOnce(groupId)
        } catch (error) {
          lastError = error
          if (attempt >= settings.autoRetryCount) {
            throw error
          }

          if (retryDelayMs > 0) {
            await delay(retryDelayMs)
          }
        }
      }

      throw lastError instanceof Error ? lastError : new Error('抓取失败')
    })
  }

  async function fetchAllTopicsOnce(groupId: string): Promise<ImportedTopic[]> {
    const safetyLimit = 1000
    const topics: ImportedTopic[] = []
    const seenTopicIds = new Set<string>()
    const seenCursors = new Set<string>()
    let cursor: string | undefined

    for (let page = 0; page < safetyLimit; page += 1) {
      const pageResult = await fetchTopicPage(groupId, cursor)

      for (const topic of pageResult.topics) {
        if (seenTopicIds.has(topic.topicId)) {
          continue
        }

        seenTopicIds.add(topic.topicId)
        topics.push(topic)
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

  async function withConcurrencyLimit<T>(task: () => Promise<T>): Promise<T> {
    await acquireSlot()

    try {
      return await task()
    } finally {
      releaseSlot()
    }
  }

  async function acquireSlot(): Promise<void> {
    while (true) {
      const settings = normalizeSettings(await readSettings())
      if (runningCount < settings.maxConcurrentGroups) {
        runningCount += 1
        return
      }

      await new Promise<void>((resolve) => {
        waiters.push(resolve)
      })
    }
  }

  function releaseSlot() {
    runningCount = Math.max(0, runningCount - 1)
    waiters.shift()?.()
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
