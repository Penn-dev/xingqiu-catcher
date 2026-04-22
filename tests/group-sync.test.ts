import { describe, expect, it, vi } from 'vitest'

import { createGroupSyncService } from '../server/services/group-sync.js'
import type { ImportedTopic } from '../shared/contracts.js'

describe('group sync service', () => {
  it('dedupes topics across pages and stops when the cursor repeats', async () => {
    const fetchTopicPage = vi
      .fn<
        (groupId: string, cursor?: string) => Promise<{
          topics: ImportedTopic[]
          nextCursor?: string
        }>
      >()
      .mockResolvedValueOnce({
        topics: [
          { topicId: '1', titleHint: 'First' },
          { topicId: '2', titleHint: 'Second' },
        ],
        nextCursor: 'cursor-a',
      })
      .mockResolvedValueOnce({
        topics: [
          { topicId: '2', titleHint: 'Second duplicate' },
          { topicId: '3', titleHint: 'Third' },
        ],
        nextCursor: 'cursor-a',
      })

    const service = createGroupSyncService(fetchTopicPage)
    const topics = await service.fetchAllTopics('group-1')

    expect(fetchTopicPage).toHaveBeenCalledTimes(2)
    expect(fetchTopicPage).toHaveBeenNthCalledWith(1, 'group-1', undefined)
    expect(fetchTopicPage).toHaveBeenNthCalledWith(2, 'group-1', 'cursor-a')
    expect(topics.map((topic) => topic.topicId)).toEqual(['1', '2', '3'])
  })

  it('throws when pagination exceeds the safety limit without ending naturally', async () => {
    const fetchTopicPage = vi.fn<
      (groupId: string, cursor?: string) => Promise<{
        topics: ImportedTopic[]
        nextCursor?: string
      }>
    >(async (_groupId, cursor) => ({
      topics: [{ topicId: cursor ? `${cursor}-topic` : 'root-topic' }],
      nextCursor: cursor ? `${cursor}-next` : 'cursor-1',
    }))

    const service = createGroupSyncService(fetchTopicPage)

    await expect(service.fetchAllTopics('group-1')).rejects.toThrow('分页超过安全上限')
  })

  it('retries failed sync attempts using the configured retry count', async () => {
    const fetchTopicPage = vi
      .fn<
        (groupId: string, cursor?: string) => Promise<{
          topics: ImportedTopic[]
          nextCursor?: string
        }>
      >()
      .mockRejectedValueOnce(new Error('temporary upstream failure'))
      .mockResolvedValueOnce({
        topics: [{ topicId: 'retry-topic', titleHint: 'Recovered' }],
      })

    const service = createGroupSyncService(fetchTopicPage, {
      readSettings: async () => ({
        maxConcurrentGroups: 2,
        autoRetryCount: 1,
      }),
      retryDelayMs: 0,
    })

    const topics = await service.fetchAllTopics('group-retry')

    expect(fetchTopicPage).toHaveBeenCalledTimes(2)
    expect(topics.map((topic) => topic.topicId)).toEqual(['retry-topic'])
  })

  it('limits concurrent group syncs using the configured max concurrency', async () => {
    const resolvers: Array<() => void> = []
    let inFlight = 0
    let maxObserved = 0

    const fetchTopicPage = vi.fn<
      (groupId: string, cursor?: string) => Promise<{
        topics: ImportedTopic[]
        nextCursor?: string
      }>
    >(async (groupId) => {
      inFlight += 1
      maxObserved = Math.max(maxObserved, inFlight)

      await new Promise<void>((resolve) => {
        resolvers.push(resolve)
      })

      inFlight -= 1
      return {
        topics: [{ topicId: `${groupId}-topic`, titleHint: groupId }],
      }
    })

    const service = createGroupSyncService(fetchTopicPage, {
      readSettings: async () => ({
        maxConcurrentGroups: 1,
        autoRetryCount: 0,
      }),
      retryDelayMs: 0,
    })

    const first = service.fetchAllTopics('group-a')
    const second = service.fetchAllTopics('group-b')

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fetchTopicPage).toHaveBeenCalledTimes(1)

    resolvers.shift()?.()
    for (let attempt = 0; attempt < 20 && fetchTopicPage.mock.calls.length < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(fetchTopicPage).toHaveBeenCalledTimes(2)

    resolvers.shift()?.()

    await expect(first).resolves.toEqual([{ topicId: 'group-a-topic', titleHint: 'group-a' }])
    await expect(second).resolves.toEqual([{ topicId: 'group-b-topic', titleHint: 'group-b' }])
    expect(maxObserved).toBe(1)
  })

  it('stops pagination early during incremental sync once a full page is no newer than local latest time', async () => {
    const fetchTopicPage = vi
      .fn<
        (groupId: string, cursor?: string) => Promise<{
          topics: ImportedTopic[]
          nextCursor?: string
        }>
      >()
      .mockResolvedValueOnce({
        topics: [
          { topicId: 'new-1', createTimeHint: '2026-04-02T10:00:00.000Z' },
          { topicId: 'new-2', createTimeHint: '2026-04-01T10:00:00.000Z' },
        ],
        nextCursor: 'cursor-a',
      })
      .mockResolvedValueOnce({
        topics: [
          { topicId: 'old-1', createTimeHint: '2026-03-01T10:00:00.000Z' },
          { topicId: 'old-2', createTimeHint: '2026-02-01T10:00:00.000Z' },
        ],
        nextCursor: 'cursor-b',
      })

    const service = createGroupSyncService(fetchTopicPage)
    const topics = await service.fetchAllTopics('group-incremental', {
      mode: 'incremental',
      since: '2026-03-15T00:00:00.000Z',
    })

    expect(fetchTopicPage).toHaveBeenCalledTimes(2)
    expect(topics.map((topic) => topic.topicId)).toEqual(['new-1', 'new-2'])
  })

  it('treats incremental sync as full sync when local latest time is unavailable', async () => {
    const fetchTopicPage = vi
      .fn<
        (groupId: string, cursor?: string) => Promise<{
          topics: ImportedTopic[]
          nextCursor?: string
        }>
      >()
      .mockResolvedValueOnce({
        topics: [{ topicId: 'topic-1', createTimeHint: '2026-04-02T10:00:00.000Z' }],
      })

    const service = createGroupSyncService(fetchTopicPage)
    const topics = await service.fetchAllTopics('group-fallback', {
      mode: 'incremental',
      since: 'invalid-date',
    })

    expect(topics.map((topic) => topic.topicId)).toEqual(['topic-1'])
  })

  it('reports topic discovery progress while paginating large groups', async () => {
    const fetchTopicPage = vi
      .fn<
        (groupId: string, cursor?: string) => Promise<{
          topics: ImportedTopic[]
          nextCursor?: string
        }>
      >()
      .mockResolvedValueOnce({
        topics: [
          { topicId: 'topic-1', createTimeHint: '2026-04-02T10:00:00.000Z' },
          { topicId: 'topic-2', createTimeHint: '2026-04-02T09:00:00.000Z' },
        ],
        nextCursor: 'cursor-a',
      })
      .mockResolvedValueOnce({
        topics: [
          { topicId: 'topic-2', createTimeHint: '2026-04-02T09:00:00.000Z' },
          { topicId: 'topic-3', createTimeHint: '2026-04-02T08:00:00.000Z' },
        ],
      })

    const progress: Array<{ pages: number; topics: number }> = []
    const service = createGroupSyncService(fetchTopicPage)
    const topics = await service.fetchAllTopics('group-progress', {
      onDiscoveryProgress: (nextProgress) => progress.push(nextProgress),
    })

    expect(topics.map((topic) => topic.topicId)).toEqual(['topic-1', 'topic-2', 'topic-3'])
    expect(progress).toEqual([
      { pages: 1, topics: 2 },
      { pages: 2, topics: 3 },
    ])
  })

  it('stops pagination when a later page contains no newly discovered topics', async () => {
    const fetchTopicPage = vi
      .fn<
        (groupId: string, cursor?: string) => Promise<{
          topics: ImportedTopic[]
          nextCursor?: string
        }>
      >()
      .mockResolvedValueOnce({
        topics: [
          { topicId: 'topic-1', createTimeHint: '2026-04-02T10:00:00.000Z' },
          { topicId: 'topic-2', createTimeHint: '2026-04-02T09:00:00.000Z' },
        ],
        nextCursor: 'cursor-a',
      })
      .mockResolvedValueOnce({
        topics: [
          { topicId: 'topic-1', createTimeHint: '2026-04-02T10:00:00.000Z' },
          { topicId: 'topic-2', createTimeHint: '2026-04-02T09:00:00.000Z' },
        ],
        nextCursor: 'cursor-b',
      })

    const service = createGroupSyncService(fetchTopicPage)
    const topics = await service.fetchAllTopics('group-cycle')

    expect(fetchTopicPage).toHaveBeenCalledTimes(2)
    expect(topics.map((topic) => topic.topicId)).toEqual(['topic-1', 'topic-2'])
  })

  it('can cancel while waiting for a concurrency slot', async () => {
    const resolvers: Array<() => void> = []
    let cancelled = false

    const fetchTopicPage = vi.fn<
      (groupId: string, cursor?: string) => Promise<{
        topics: ImportedTopic[]
        nextCursor?: string
      }>
    >(async (groupId) => {
      await new Promise<void>((resolve) => {
        resolvers.push(resolve)
      })

      return {
        topics: [{ topicId: `${groupId}-topic` }],
      }
    })

    const service = createGroupSyncService(fetchTopicPage, {
      readSettings: async () => ({
        maxConcurrentGroups: 1,
        autoRetryCount: 0,
      }),
      retryDelayMs: 0,
      slotPollMs: 5,
    })

    const first = service.fetchAllTopics('group-a')
    const second = service.fetchAllTopics('group-b', {
      isCancelled: () => cancelled,
    })

    await new Promise((resolve) => setTimeout(resolve, 10))
    cancelled = true

    await expect(second).rejects.toThrow('任务已停止')

    resolvers.shift()?.()
    await expect(first).resolves.toEqual([{ topicId: 'group-a-topic' }])
  })

  it('supports groups with more than one thousand pages without restarting from page one', async () => {
    let page = 0
    const fetchTopicPage = vi.fn<
      (groupId: string, cursor?: string) => Promise<{
        topics: ImportedTopic[]
        nextCursor?: string
      }>
    >(async () => {
      const currentPage = page
      page += 1

      return {
        topics: [
          {
            topicId: `topic-${currentPage}`,
            createTimeHint: `2026-04-15T00:${String(currentPage % 60).padStart(2, '0')}:00.000Z`,
          },
        ],
        nextCursor: currentPage >= 1000 ? undefined : `cursor-${currentPage + 1}`,
      }
    })

    const service = createGroupSyncService(fetchTopicPage)
    const topics = await service.fetchAllTopics('group-large')

    expect(fetchTopicPage).toHaveBeenCalledTimes(1001)
    expect(topics).toHaveLength(1001)
    expect(topics.at(0)?.topicId).toBe('topic-0')
    expect(topics.at(-1)?.topicId).toBe('topic-1000')
  })
})
