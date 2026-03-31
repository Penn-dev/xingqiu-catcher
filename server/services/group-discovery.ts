import { createHash } from 'node:crypto'

import type { RuntimeConfig } from '../config.js'
import type { AutomationConsoleGroup, GroupDiscoveryResponse } from '../../shared/contracts.js'

type FetchLike = typeof fetch

type AuthVariant = {
  timestamp: string
  signature?: string
}

type HttpError = Error & {
  statusCode: number
}

export function createGroupDiscoveryService(config: RuntimeConfig, fetchImpl: FetchLike = fetch) {
  async function listGroups(): Promise<GroupDiscoveryResponse> {
    const response = await fetchWithAuthVariants(fetchImpl, config)

    if (!response.ok) {
      const body = await safeJson(response)
      throw createHttpError(response.status, `Failed to fetch groups. Payload: ${previewPayload(body)}`)
    }

    const payload = (await safeJson(response)) as {
      resp_data?: {
        groups?: Array<Record<string, unknown>>
      }
    }

    const rows = Array.isArray(payload.resp_data?.groups) ? payload.resp_data.groups : []
    const groups = rows.map(normalizeGroup).filter((group) => group.groupId)

    return {
      joined: groups.filter((group) => group.membership === 'joined'),
      managed: groups.filter((group) => group.membership === 'managed'),
    }
  }

  return { listGroups }
}

async function fetchWithAuthVariants(fetchImpl: FetchLike, config: RuntimeConfig): Promise<Response> {
  const attempts = buildAuthVariants(config)
  let lastError: unknown

  for (const attempt of attempts) {
    try {
      const response = await fetchImpl(`${config.zsxq.apiBaseUrl}/groups`, {
        headers: buildHeaders(config, attempt),
      })

      if (response.status === 429) {
        lastError = createHttpError(429, 'Rate limited while loading groups.')
        continue
      }

      if (response.status === 401 || response.status === 403) {
        lastError = createHttpError(response.status, 'Authentication failed while loading groups.')
        continue
      }

      return response
    } catch (error) {
      lastError = error
    }
  }

  if (lastError instanceof Error) {
    throw lastError
  }

  throw createHttpError(400, 'Failed to load groups from ZSXQ.')
}

function normalizeGroup(row: Record<string, unknown>): AutomationConsoleGroup {
  const role = typeof row.role === 'string' ? row.role : 'member'

  return {
    groupId: toStringValue(row.group_id ?? row.groupId ?? ''),
    name: toStringValue(row.name ?? row.group_name ?? ''),
    description: typeof row.description === 'string' ? row.description : '',
    membership: role === 'owner' || role === 'admin' ? 'managed' : 'joined',
    topicCount: toOptionalNumber(
      row.topic_count ?? row.topicCount ?? row.topics_count ?? row.topicsCount ?? row.topic_total ?? row.topicTotal,
    ),
    remoteLatestTime: toOptionalIsoString(
      row.latest_topic_time ??
        row.latestTopicTime ??
        row.update_time ??
        row.updated_at ??
        row.last_update_time ??
        row.lastUpdatedTime ??
        row.latest_time ??
        row.latestTime ??
        row.last_post_time ??
        row.lastPostTime,
    ),
  }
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

function createHttpError(statusCode: number, message: string): HttpError {
  const error = new Error(message) as HttpError
  error.statusCode = statusCode
  return error
}

async function safeJson(response: Response): Promise<unknown> {
  const text = await response.text()

  if (!text) {
    return ''
  }

  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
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

function sha1(input: string): string {
  return createHash('sha1').update(input).digest('hex')
}

function toStringValue(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

function toOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  return undefined
}

function toOptionalIsoString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString()
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 1e12 ? value * 1000 : value
    const parsed = new Date(milliseconds)
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
  }

  return undefined
}
