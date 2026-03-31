import { createHash } from 'node:crypto'

import type { RuntimeConfig } from '../config.js'
import type { AutomationConsoleGroup, GroupDiscoveryResponse } from '../../shared/contracts.js'

type FetchLike = typeof fetch

type AuthVariant = {
  timestamp: string
  signature?: string
}

export function createGroupDiscoveryService(config: RuntimeConfig, fetchImpl: FetchLike = fetch) {
  async function listGroups(): Promise<GroupDiscoveryResponse> {
    const response = await fetchWithAuthVariants(fetchImpl, config)

    if (!response.ok) {
      const body = await safeJson(response)
      throw new Error(`Failed to fetch groups. Status: ${response.status}. Payload: ${previewPayload(body)}`)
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
        lastError = new Error('Rate limited while loading groups.')
        continue
      }

      if (response.status === 401 || response.status === 403) {
        lastError = new Error('Authentication failed while loading groups.')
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

  throw new Error('Failed to load groups from ZSXQ.')
}

function normalizeGroup(row: Record<string, unknown>): AutomationConsoleGroup {
  const role = typeof row.role === 'string' ? row.role : 'member'

  return {
    groupId: toStringValue(row.group_id ?? row.groupId ?? ''),
    name: toStringValue(row.name ?? row.group_name ?? '未命名星球'),
    description: typeof row.description === 'string' ? row.description : '',
    membership: role === 'owner' || role === 'admin' ? 'managed' : 'joined',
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

function sha1(input: string): string {
  return createHash('sha1').update(input).digest('hex')
}

function toStringValue(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}
