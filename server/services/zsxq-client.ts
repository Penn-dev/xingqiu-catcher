import { createHash } from 'node:crypto'

import type { RuntimeConfig } from '../config.js'
import type { ImportedTopic, PrefetchedTopicPayload } from '../../shared/contracts.js'
import type { ZsxqTopic } from './markdown-writer.js'

type FetchLike = typeof fetch

export class ZsxqClientError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ZsxqClientError'
  }
}

type AuthVariant = {
  timestamp: string
  signature?: string
}

export function createZsxqClient(config: RuntimeConfig, fetchImpl: FetchLike = fetch) {
  async function fetchTopicDetail(topic: ImportedTopic): Promise<ZsxqTopic> {
    const attempts = buildAuthVariants(config)
    let lastError: ZsxqClientError | undefined

    for (const attempt of attempts) {
      try {
        const response = await fetchImpl(`${config.zsxq.apiBaseUrl}/topics/${topic.topicId}/info`, {
          headers: buildHeaders(config, attempt),
        })

        if (response.status === 429) {
          await wait(config.zsxq.requestDelayMs * 2)
          lastError = new ZsxqClientError('Rate limited by ZSXQ.', 429)
          continue
        }

        if (response.status === 401 || response.status === 403) {
          lastError = new ZsxqClientError('Authentication failed. Check your token, session, or signature.', response.status)
          continue
        }

        if (!response.ok) {
          const body = await safeJson(response)
          throw new ZsxqClientError(`ZSXQ returned ${response.status}.`, response.status, body)
        }

        const payload = await safeJson(response)
        const topicRecord = extractTopic(payload)
        if (!topicRecord) {
          throw new ZsxqClientError(
            `ZSXQ response did not contain resp_data.topic. Payload preview: ${previewPayload(payload)}`,
            response.status,
            payload,
          )
        }

        return topicRecord
      } catch (error) {
        if (error instanceof ZsxqClientError) {
          lastError = error
          continue
        }

        lastError = new ZsxqClientError(
          error instanceof Error ? error.message : 'Unexpected network error while requesting ZSXQ.',
        )
      } finally {
        if (config.zsxq.requestDelayMs > 0) {
          await wait(config.zsxq.requestDelayMs)
        }
      }
    }

    throw lastError ?? new ZsxqClientError('Failed to fetch topic detail from ZSXQ.')
  }

  async function fetchTopicsFromListUrl(listUrl: string): Promise<ImportedTopic[]> {
    const attempts = expandAuthVariants(buildAuthVariants(config), 4)
    let lastError: ZsxqClientError | undefined

    for (const attempt of attempts) {
      try {
        const response = await fetchImpl(listUrl, {
          headers: buildHeaders(config, attempt),
        })

        if (response.status === 429) {
          await wait(config.zsxq.requestDelayMs * 2)
          lastError = new ZsxqClientError('Rate limited while loading topic list.', 429)
          continue
        }

        if (response.status === 401 || response.status === 403) {
          lastError = new ZsxqClientError('Authentication failed while loading topic list.', response.status)
          continue
        }

        if (!response.ok) {
          const body = await safeJson(response)
          throw new ZsxqClientError(`ZSXQ list request returned ${response.status}.`, response.status, body)
        }

        const payload = await safeJson(response)
        if (isRetriableTopicListPayload(payload)) {
          lastError = new ZsxqClientError('ZSXQ returned a transient internal error while loading topic list.', response.status, payload)
          await wait(Math.max(config.zsxq.requestDelayMs * 2, 300))
          continue
        }

        const topics = extractTopics(payload)
        if (!topics) {
          throw new ZsxqClientError(
            `ZSXQ list response did not contain resp_data.topics. Payload preview: ${previewPayload(payload)}`,
            response.status,
            payload,
          )
        }

        return topics
          .map((topic): ImportedTopic | undefined => {
            const record = topic as Record<string, unknown>
            const topicId =
              typeof record.topic_uid === 'string'
                ? record.topic_uid
                : typeof record.topic_uid === 'number'
                  ? String(record.topic_uid)
                  : typeof record.topic_id === 'string'
                    ? record.topic_id
                    : typeof record.topic_id === 'number'
                      ? String(record.topic_id)
                      : undefined
            if (!topicId) {
              return undefined
            }

            const title =
              typeof record.title === 'string' && record.title.trim()
                ? record.title.trim().split(/\r?\n/)[0]
                : undefined
            const createTime = typeof record.create_time === 'string' ? record.create_time : undefined

            const prefetchedTopic = topic as PrefetchedTopicPayload

            return {
              topicId,
              titleHint: title,
              createTimeHint: createTime,
              prefetchedTopic,
            }
          })
          .filter((topic): topic is ImportedTopic => topic !== undefined)
      } catch (error) {
        if (error instanceof ZsxqClientError) {
          lastError = error
          continue
        }

        lastError = new ZsxqClientError(
          error instanceof Error ? error.message : 'Unexpected error while loading topic list.',
        )
      } finally {
        if (config.zsxq.requestDelayMs > 0) {
          await wait(config.zsxq.requestDelayMs)
        }
      }
    }

    throw lastError ?? new ZsxqClientError('Failed to load topic list from ZSXQ.')
  }

  async function fetchInlineArticleMarkdown(articleUrl: string): Promise<string> {
    const attempts = buildAuthVariants(config)
    let lastError: ZsxqClientError | undefined

    for (const attempt of attempts) {
      try {
        const response = await fetchImpl(articleUrl, {
          headers: {
            ...buildHeaders(config, attempt),
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        })

        if (response.status === 429) {
          await wait(config.zsxq.requestDelayMs * 2)
          lastError = new ZsxqClientError('Rate limited while loading article body.', 429)
          continue
        }

        if (response.status === 401 || response.status === 403) {
          lastError = new ZsxqClientError('Authentication failed while loading article body.', response.status)
          continue
        }

        if (!response.ok) {
          const body = await response.text()
          throw new ZsxqClientError(`ZSXQ article request returned ${response.status}.`, response.status, body)
        }

        const html = await response.text()
        const markdown = convertArticleHtmlToMarkdown(html)
        if (!markdown.trim()) {
          throw new ZsxqClientError('Article page was fetched but no readable content was extracted.')
        }

        return markdown
      } catch (error) {
        if (error instanceof ZsxqClientError) {
          lastError = error
          continue
        }

        lastError = new ZsxqClientError(
          error instanceof Error ? error.message : 'Unexpected error while loading article body.',
        )
      } finally {
        if (config.zsxq.requestDelayMs > 0) {
          await wait(config.zsxq.requestDelayMs)
        }
      }
    }

    throw lastError ?? new ZsxqClientError('Failed to load article body from ZSXQ.')
  }

  async function fetchFileDownloadUrl(fileId: string | number): Promise<string> {
    const attempts = buildAuthVariants(config)
    let lastError: ZsxqClientError | undefined

    for (const attempt of attempts) {
      try {
        const response = await fetchImpl(`${config.zsxq.apiBaseUrl}/files/${encodeURIComponent(String(fileId))}/download_url`, {
          headers: buildHeaders(config, attempt),
        })

        if (response.status === 429) {
          await wait(config.zsxq.requestDelayMs * 2)
          lastError = new ZsxqClientError('Rate limited while loading file download url.', 429)
          continue
        }

        if (response.status === 401 || response.status === 403) {
          lastError = new ZsxqClientError('Authentication failed while loading file download url.', response.status)
          continue
        }

        if (!response.ok) {
          const body = await safeJson(response)
          throw new ZsxqClientError(`ZSXQ file request returned ${response.status}.`, response.status, body)
        }

        const payload = await safeJson(response)
        const downloadUrl = extractDownloadUrl(payload)
        if (!downloadUrl) {
          throw new ZsxqClientError(
            `ZSXQ file response did not contain resp_data.download_url. Payload preview: ${previewPayload(payload)}`,
            response.status,
            payload,
          )
        }

        return downloadUrl
      } catch (error) {
        if (error instanceof ZsxqClientError) {
          lastError = error
          continue
        }

        lastError = new ZsxqClientError(
          error instanceof Error ? error.message : 'Unexpected error while loading file download url.',
        )
      } finally {
        if (config.zsxq.requestDelayMs > 0) {
          await wait(config.zsxq.requestDelayMs)
        }
      }
    }

    throw lastError ?? new ZsxqClientError('Failed to load file download url from ZSXQ.')
  }

  return {
    fetchTopicDetail,
    fetchTopicsFromListUrl,
    fetchInlineArticleMarkdown,
    fetchFileDownloadUrl,
  }
}

function expandAuthVariants(variants: AuthVariant[], extraRetries: number): AuthVariant[] {
  if (variants.length === 0 || extraRetries <= 0) {
    return variants
  }

  const expanded = [...variants]
  const fallback = variants.at(-1)
  if (!fallback) {
    return expanded
  }

  for (let index = 0; index < extraRetries; index += 1) {
    expanded.push({
      ...fallback,
      timestamp: `${Date.now() + index + 1}`,
    })
  }

  return expanded
}

function buildHeaders(config: RuntimeConfig, variant: AuthVariant): Record<string, string> {
  const cookieParts = [`zsxq_access_token=${config.zsxq.accessToken ?? ''}`]
  if (config.zsxq.sessionId) {
    cookieParts.push(`zsxqsessionid=${config.zsxq.sessionId}`)
  }

  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    Referer: 'https://t.zsxq.com/',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
    Cookie: cookieParts.join('; '),
    'x-timestamp': variant.timestamp,
  }

  if (variant.signature) {
    headers['x-signature'] = variant.signature
  }

  return headers
}

function buildAuthVariants(config: RuntimeConfig): AuthVariant[] {
  const token = config.zsxq.accessToken ?? ''
  const seconds = `${Math.floor(Date.now() / 1000)}`
  const millis = `${Date.now()}`

  return [
    { timestamp: millis, signature: sha1(`${token}_${millis}`) },
    { timestamp: seconds, signature: sha1(`${token}_${seconds}`) },
    { timestamp: millis, signature: sha1(millis) },
    { timestamp: seconds, signature: sha1(seconds) },
    { timestamp: millis },
  ]
}

function isRetriableTopicListPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') {
    return false
  }

  const record = payload as Record<string, unknown>
  return record.succeeded === false && Number(record.code) === 1059
}

function extractTopic(payload: unknown): ZsxqTopic | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined
  }

  const respData = (payload as Record<string, unknown>).resp_data
  if (!respData || typeof respData !== 'object') {
    return undefined
  }

  const topic = (respData as Record<string, unknown>).topic
  if (!topic || typeof topic !== 'object') {
    return undefined
  }

  return topic as ZsxqTopic
}

function extractTopics(payload: unknown): unknown[] | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined
  }

  const respData = (payload as Record<string, unknown>).resp_data
  if (!respData || typeof respData !== 'object') {
    return undefined
  }

  const topics = (respData as Record<string, unknown>).topics
  return Array.isArray(topics) ? topics : undefined
}

function extractDownloadUrl(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined
  }

  const respData = (payload as Record<string, unknown>).resp_data
  if (!respData || typeof respData !== 'object') {
    return undefined
  }

  const downloadUrl = (respData as Record<string, unknown>).download_url
  return typeof downloadUrl === 'string' && downloadUrl.trim() ? downloadUrl : undefined
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown
  } catch {
    return await response.text()
  }
}

function previewPayload(payload: unknown): string {
  try {
    const serialized = JSON.stringify(payload)
    return serialized.length > 280 ? `${serialized.slice(0, 280)}...` : serialized
  } catch {
    return String(payload)
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function sha1(input: string): string {
  return createHash('sha1').update(input).digest('hex')
}

function convertArticleHtmlToMarkdown(html: string): string {
  const scopedHtml = extractArticleContent(html)
  const withoutScripts = scopedHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')

  const withImages = withoutScripts.replace(/<img[^>]*src="([^"]+)"[^>]*>/gi, (match, src) => {
    const altMatch = match.match(/alt="([^"]*)"/i)
    const label = (altMatch?.[1] || 'Image').trim()
    return `\n\n![${label}](${src})\n\n`
  })

  const withBreaks = withImages
    .replace(/<\/(h1|h2|h3|h4|h5|h6|p|div|li|ul|ol|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(h1|h2|h3|h4|h5|h6)[^>]*>/gi, '\n## ')
    .replace(/<li[^>]*>/gi, '- ')

  const linksHandled = withBreaks.replace(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, text) => {
    const label = decodeHtml(stripHtml(text)).trim() || href
    return `[${label}](${href})`
  })

  const decoded = decodeHtml(stripHtml(linksHandled))
    .replace(/\u00a0/g, ' ')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return cleanupConvertedMarkdown(decoded)
}

function extractArticleContent(html: string): string {
  const primaryContainer = extractBalancedDivByClasses(html, ['content', 'ql-editor'])
  if (primaryContainer) {
    return primaryContainer
  }

  const previewContainer = extractBalancedDivByClasses(html, ['milkdown-preview'])
  if (previewContainer) {
    return previewContainer
  }

  return html
}

function extractBalancedDivByClasses(html: string, requiredClasses: string[]): string | undefined {
  const classPattern = requiredClasses.map((name) => `(?=[^"]*\\b${escapeRegExp(name)}\\b)`).join('')
  const openTagPattern = new RegExp(`<div\\b[^>]*class="${classPattern}[^"]*"[^>]*>`, 'i')
  const match = openTagPattern.exec(html)
  if (!match || match.index === undefined) {
    return undefined
  }

  const startIndex = match.index + match[0].length
  const tagPattern = /<\/?div\b[^>]*>/gi
  tagPattern.lastIndex = startIndex
  let depth = 1

  for (let next = tagPattern.exec(html); next; next = tagPattern.exec(html)) {
    if (next[0].startsWith('</')) {
      depth -= 1
      if (depth === 0) {
        return html.slice(startIndex, next.index)
      }
      continue
    }

    depth += 1
  }

  return undefined
}

function cleanupConvertedMarkdown(markdown: string): string {
  if (!markdown) {
    return ''
  }

  const blocks = markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)

  const cleaned: string[] = []
  for (const block of blocks) {
    if (block === '-') {
      continue
    }

    if (cleaned.at(-1) === block) {
      continue
    }

    cleaned.push(block)
  }

  return cleaned.join('\n\n').trim()
}

function stripHtml(input: string): string {
  return input.replace(/<[^>]+>/g, '')
}

function decodeHtml(input: string): string {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
