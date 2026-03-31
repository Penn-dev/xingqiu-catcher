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
})
