import { describe, expect, it } from 'vitest'

import { extractGroupTopicsApiUrls, normalizeImportedTopics } from '../server/services/import-normalizer.js'

describe('normalizeImportedTopics', () => {
  it('parses JSON arrays, removes duplicates, and records invalid rows', () => {
    const rawInput = JSON.stringify([
      { topicId: '123456789', titleHint: 'First' },
      { url: 'https://t.zsxq.com/topic/123456789', titleHint: 'Duplicate' },
      { url: 'https://t.zsxq.com/topic/987654321', title: 'Second' },
      { foo: 'bar' },
    ])

    const result = normalizeImportedTopics(rawInput)

    expect(result.topics).toHaveLength(2)
    expect(result.duplicatesRemoved).toBe(1)
    expect(result.invalidItems).toHaveLength(1)
    expect(result.topics[1]).toMatchObject({
      topicId: '987654321',
      titleHint: 'Second',
    })
  })

  it('accepts plain text lines with topic IDs or URLs', () => {
    const rawInput = ['123456789', 'https://t.zsxq.com/topics/999888777', 'not-a-topic'].join('\n')

    const result = normalizeImportedTopics(rawInput)

    expect(result.topics.map((topic) => topic.topicId)).toEqual(['123456789', '999888777'])
    expect(result.invalidItems).toHaveLength(1)
  })

  it('parses raw resp_data.topics responses into prefetched topics', () => {
    const rawInput = JSON.stringify({
      succeeded: true,
      resp_data: {
        topics: [
          {
            topic_id: 55188584222188540,
            title: 'OpenClaw',
            create_time: '2026-03-10T10:00:00.000Z',
            solution: {
              text: 'OpenClaw body',
              owner: { name: 'Author A' },
              task_id: 5121428281151414,
              images: [
                {
                  original: { url: 'https://images.zsxq.com/demo.png' },
                },
              ],
            },
          },
        ],
      },
    })

    const result = normalizeImportedTopics(rawInput)

    expect(result.topics).toHaveLength(1)
    expect(result.topics[0]).toMatchObject({
      topicId: '55188584222188540',
      titleHint: 'OpenClaw',
    })
    expect(result.topics[0].prefetchedTopic?.topic_id).toBe(55188584222188540)
    expect(result.topics[0].prefetchedTopic?.solution?.owner?.name).toBe('Author A')
    expect(result.topics[0].prefetchedTopic?.solution?.task_id).toBe(5121428281151414)
  })

  it('extracts and dedupes topics?scope=all list URLs from a JSON array', () => {
    const rawInput = JSON.stringify([
      'https://api.zsxq.com/v2/groups/48884222841448/topics?scope=all&count=20',
      'https://api.zsxq.com/v2/groups/48884222841448/topics?scope=all&count=20&end_time=2025-12-03T17%3A17%3A54.721%2B0800',
      'https://api.zsxq.com/v2/groups/48884222841448/topics/sticky?count=3',
      'https://api.zsxq.com/v2/groups/48884222841448/topics?scope=all&count=20',
    ])

    expect(extractGroupTopicsApiUrls(rawInput)).toEqual([
      'https://api.zsxq.com/v2/groups/48884222841448/topics?scope=all&count=20',
      'https://api.zsxq.com/v2/groups/48884222841448/topics?scope=all&count=20&end_time=2025-12-03T17%3A17%3A54.721%2B0800',
    ])
  })
})
