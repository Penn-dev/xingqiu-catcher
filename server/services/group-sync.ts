import type { ImportedTopic } from '../../shared/contracts.js'

export type FetchTopicPage = (
  groupId: string,
  cursor?: string,
) => Promise<{
  topics: ImportedTopic[]
  nextCursor?: string
}>

export function createGroupSyncService(fetchTopicPage: FetchTopicPage) {
  async function fetchAllTopics(groupId: string): Promise<ImportedTopic[]> {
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

  return {
    fetchAllTopics,
  }
}
