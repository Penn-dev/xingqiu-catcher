import { z } from 'zod'

import type {
  ImportedTopic,
  ImportTopicsResponse,
  InvalidImportItem,
  PrefetchedTopicPayload,
} from '../../shared/contracts.js'

const importedTopicSchema = z.object({
  topicId: z.string().min(1),
  url: z.string().optional(),
  titleHint: z.string().optional(),
  createTimeHint: z.string().optional(),
  prefetchedTopic: z
    .object({
      topic_id: z.union([z.string(), z.number()]).optional(),
      topic_uid: z.union([z.string(), z.number()]).optional(),
      title: z.string().optional(),
      type: z.string().optional(),
      create_time: z.union([z.string(), z.number()]).optional(),
      talk: z
        .object({
          text: z.string().optional(),
          task_id: z.union([z.string(), z.number()]).optional(),
          task_uid: z.union([z.string(), z.number()]).optional(),
          owner: z.object({ name: z.string().optional() }).passthrough().optional(),
          article: z
            .object({
              title: z.string().optional(),
              article_id: z.union([z.string(), z.number()]).optional(),
              article_url: z.string().optional(),
              inline_article_url: z.string().optional(),
              markdown: z.string().optional(),
            })
            .passthrough()
            .optional(),
          images: z
            .array(
              z
                .object({
                  image_id: z.union([z.string(), z.number()]).optional(),
                  type: z.string().optional(),
                  thumbnail: z.object({ url: z.string().optional() }).passthrough().optional(),
                  large: z.object({ url: z.string().optional() }).passthrough().optional(),
                  original: z.object({ url: z.string().optional() }).passthrough().optional(),
                })
                .passthrough(),
            )
            .optional(),
        })
        .passthrough()
        .optional(),
      task: z
        .object({
          text: z.string().optional(),
          owner: z.object({ name: z.string().optional() }).passthrough().optional(),
        })
        .passthrough()
        .optional(),
      question: z
        .object({
          text: z.string().optional(),
          owner: z.object({ name: z.string().optional() }).passthrough().optional(),
          questionee: z.object({ name: z.string().optional() }).passthrough().optional(),
        })
        .passthrough()
        .optional(),
      answer: z
        .object({
          text: z.string().optional(),
          owner: z.object({ name: z.string().optional() }).passthrough().optional(),
        })
        .passthrough()
        .optional(),
      solution: z
        .object({
          text: z.string().optional(),
          task_id: z.union([z.string(), z.number()]).optional(),
          task_uid: z.union([z.string(), z.number()]).optional(),
          owner: z.object({ name: z.string().optional() }).passthrough().optional(),
          images: z
            .array(
              z
                .object({
                  image_id: z.union([z.string(), z.number()]).optional(),
                  type: z.string().optional(),
                  thumbnail: z.object({ url: z.string().optional() }).passthrough().optional(),
                  large: z.object({ url: z.string().optional() }).passthrough().optional(),
                  original: z.object({ url: z.string().optional() }).passthrough().optional(),
                })
                .passthrough(),
            )
            .optional(),
        })
        .passthrough()
        .optional(),
      owner: z.object({ name: z.string().optional() }).optional(),
    })
    .passthrough()
    .optional(),
})

type LooseRecord = Record<string, unknown>

export const GROUP_TOPICS_URL_MARKER = '__GROUP_TOPICS_API_URL__'
const TOPIC_ID_REGEX = /(?:topics?|topic)[^0-9]{0,8}([0-9]{6,})/i
const DIGIT_ONLY_REGEX = /^\d{6,}$/

export function normalizeImportedTopics(rawInput: string): ImportTopicsResponse {
  const trimmed = rawInput.trim()

  if (!trimmed) {
    return { topics: [], invalidItems: [], duplicatesRemoved: 0 }
  }

  const parsedItems = parseAsJson(trimmed) ?? parseAsLines(trimmed)
  const topics: ImportedTopic[] = []
  const invalidItems: InvalidImportItem[] = []
  const seen = new Set<string>()
  let duplicatesRemoved = 0

  for (const item of parsedItems) {
    const normalized = normalizeItem(item)
    if (!normalized.ok) {
      invalidItems.push({ raw: stringifyRaw(item), reason: normalized.reason })
      continue
    }

    const safeTopic = importedTopicSchema.parse(normalized.value)
    if (seen.has(safeTopic.topicId)) {
      duplicatesRemoved += 1
      continue
    }

    seen.add(safeTopic.topicId)
    topics.push(safeTopic)
  }

  return { topics, invalidItems, duplicatesRemoved }
}

function parseAsJson(trimmed: string): unknown[] | null {
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (Array.isArray(parsed)) {
      return parsed
    }

    if (parsed && typeof parsed === 'object') {
      const objectValue = parsed as Record<string, unknown>
      for (const key of ['topics', 'items', 'data', 'results']) {
        const candidate = objectValue[key]
        if (Array.isArray(candidate)) {
          return candidate
        }
      }

      const respData = objectValue.resp_data
      if (respData && typeof respData === 'object') {
        const topics = (respData as Record<string, unknown>).topics
        if (Array.isArray(topics)) {
          return topics.map((topic) => ({
            topic: topic,
          }))
        }
      }
    }

    return [parsed]
  } catch {
    return null
  }
}

function parseAsLines(trimmed: string): string[] {
  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function normalizeItem(item: unknown):
  | { ok: true; value: ImportedTopic }
  | { ok: false; reason: string } {
  if (typeof item === 'string') {
    return normalizeStringItem(item)
  }

  if (!item || typeof item !== 'object') {
    return { ok: false, reason: 'Only JSON objects, strings, URLs, or topic IDs are supported.' }
  }

  const record = item as LooseRecord
  const candidateUrl = firstString(record.url, record.listUrl, record.apiUrl)
  if (isGroupTopicsApiUrl(candidateUrl)) {
    return { ok: false, reason: GROUP_TOPICS_URL_MARKER }
  }

  const prefetchedTopic = extractPrefetchedTopic(record)
  if (prefetchedTopic) {
    const topicId = extractTopicIdFromUnknown(prefetchedTopic.topic_uid ?? prefetchedTopic.topic_id)
    if (!topicId) {
      return { ok: false, reason: 'Prefetched topic is missing topic_uid/topic_id.' }
    }

    return {
      ok: true,
      value: {
        topicId,
        url: firstString(record.url),
        titleHint: firstString(record.titleHint, record.title, prefetchedTopic.title),
        createTimeHint: firstString(record.createTimeHint, record.createTime, prefetchedTopic.create_time),
        prefetchedTopic,
      },
    }
  }

  const topicId = firstString(
    record.topicId,
    record.topic_uid,
    record.topic_id,
    record.id,
    record.topicID,
    extractTopicId(firstString(record.url)),
  )
  if (!topicId) {
    return { ok: false, reason: 'Missing topicId or a parsable topic URL.' }
  }

  return {
    ok: true,
    value: {
      topicId,
      url: firstString(record.url),
      titleHint: firstString(record.titleHint, record.title, record.name),
      createTimeHint: firstString(record.createTimeHint, record.createTime, record.create_time, record.time),
    },
  }
}

function extractPrefetchedTopic(record: LooseRecord): PrefetchedTopicPayload | undefined {
  const candidate = (record.prefetchedTopic ?? record.topic ?? record.rawTopic) as PrefetchedTopicPayload | undefined
  if (!candidate || typeof candidate !== 'object') {
    return undefined
  }
  return candidate
}

function normalizeStringItem(value: string):
  | { ok: true; value: ImportedTopic }
  | { ok: false; reason: string } {
  if (isGroupTopicsApiUrl(value)) {
    return { ok: false, reason: GROUP_TOPICS_URL_MARKER }
  }

  const topicId = extractTopicId(value)
  if (!topicId) {
    return { ok: false, reason: 'Could not find a topicId in the line.' }
  }

  return {
    ok: true,
    value: {
      topicId,
      url: value.startsWith('http') ? value : undefined,
    },
  }
}

export function extractGroupTopicsApiUrls(rawInput: string): string[] {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return []
  }

  const parsedItems = parseAsJson(trimmed) ?? parseAsLines(trimmed)
  const urls: string[] = []
  const seen = new Set<string>()

  for (const item of parsedItems) {
    const url = extractListUrl(item)
    if (!url || seen.has(url)) {
      continue
    }

    seen.add(url)
    urls.push(url)
  }

  return urls
}

function extractTopicId(value?: string): string | undefined {
  if (!value) {
    return undefined
  }

  const trimmed = value.trim()
  if (DIGIT_ONLY_REGEX.test(trimmed)) {
    return trimmed
  }

  const urlMatch = trimmed.match(TOPIC_ID_REGEX)
  if (urlMatch?.[1]) {
    return urlMatch[1]
  }

  const fallbackDigits = trimmed.match(/\b([0-9]{6,})\b/)
  return fallbackDigits?.[1]
}

function extractTopicIdFromUnknown(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return extractTopicId(value)
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return undefined
}

function extractListUrl(item: unknown): string | undefined {
  if (typeof item === 'string') {
    return isGroupTopicsApiUrl(item) ? item.trim() : undefined
  }

  if (!item || typeof item !== 'object') {
    return undefined
  }

  const record = item as LooseRecord
  const url = firstString(record.url, record.listUrl, record.apiUrl)
  return isGroupTopicsApiUrl(url) ? url : undefined
}

function isGroupTopicsApiUrl(value?: string): boolean {
  if (!value) {
    return false
  }

  return /api\.zsxq\.com\/v2\/groups\/\d+\/topics\?.*scope=all.*count=\d+/i.test(value.trim())
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return undefined
}

function stringifyRaw(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }

  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
