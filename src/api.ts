import type {
  AuthSessionResponse,
  AuthStatusResponse,
  GroupDiscoveryResponse,
  GroupStatusCard,
  GroupStatusResponse,
  GroupSyncResponse,
  ImportTopicsResponse,
  JobSnapshot,
  StartDownloadResponse,
} from '../shared/contracts.js'

export class ApiError extends Error {
  status: number
  payload: unknown

  constructor(status: number, message: string, payload?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.payload = payload
  }
}

async function requestJson<T>(input: string | URL | Request, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
    ...init,
  })

  if (!response.ok) {
    const payload = await safeJson(response)
    const message =
      typeof payload === 'object' && payload !== null && 'message' in payload && typeof payload.message === 'string'
        ? payload.message
        : `请求失败，状态码 ${response.status}`
    throw new ApiError(response.status, message, payload)
  }

  if (response.status === 204) {
    return undefined as T
  }

  return (await response.json()) as T
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown
  } catch {
    return await response.text()
  }
}

function isNotFound(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 404
}

export async function fetchGroupCards(): Promise<GroupStatusResponse> {
  try {
    return await requestJson<GroupStatusResponse>('/api/groups/status')
  } catch (error) {
    if (isNotFound(error)) {
      const legacy = await requestJson<GroupDiscoveryResponse>('/api/groups')
      return normalizeLegacyGroupResponse(legacy)
    }

    throw error
  }
}

export function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return requestJson<AuthStatusResponse>('/api/auth/status')
}

export function startAuthSession(): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>('/api/auth/session', {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function fetchAuthSession(sessionId: string): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>(`/api/auth/session/${sessionId}`)
}

export function syncGroup(
  groupId: string,
  payload: { groupName?: string; groupDescription?: string } = {},
): Promise<GroupSyncResponse> {
  return requestJson<GroupSyncResponse>(`/api/groups/${encodeURIComponent(groupId)}/sync`, {
    method: 'POST',
    body: JSON.stringify({
      groupName: payload.groupName,
      groupDescription: payload.groupDescription,
    }),
  })
}

export function importTopics(rawInput: string): Promise<ImportTopicsResponse> {
  return requestJson<ImportTopicsResponse>('/api/import-topics', {
    method: 'POST',
    body: JSON.stringify({ rawInput }),
  })
}

export function startDownload(topics: ImportTopicsResponse['topics']): Promise<StartDownloadResponse> {
  return requestJson<StartDownloadResponse>('/api/download', {
    method: 'POST',
    body: JSON.stringify({ topics }),
  })
}

export function fetchJob(jobId: string): Promise<JobSnapshot> {
  return requestJson<JobSnapshot>(`/api/jobs/${jobId}`)
}

export function openOutputDirectory(): Promise<void> {
  return requestJson<void>('/api/open-output', { method: 'POST' })
}

export function openFileTarget(targetPath: string, selectFile = true): Promise<void> {
  return requestJson<void>('/api/open-file', {
    method: 'POST',
    body: JSON.stringify({ path: targetPath, selectFile }),
  })
}

function normalizeLegacyGroupResponse(response: GroupDiscoveryResponse): GroupStatusResponse {
  return {
    joined: response.joined.map(normalizeLegacyGroupCard),
    managed: response.managed.map(normalizeLegacyGroupCard),
  }
}

function normalizeLegacyGroupCard(card: GroupDiscoveryResponse['joined'][number]): GroupStatusCard {
  const localTopicCount = typeof card.topicCount === 'number' ? card.topicCount : 0
  const state = localTopicCount > 0 ? '已下载' : '未下载'

  return {
    groupId: card.groupId,
    name: card.name,
    description: card.description,
    membership: card.membership,
    localTopicCount,
    remoteTopicCount: undefined,
    state,
    localLatestTime: card.remoteLatestTime,
    remoteLatestTime: card.remoteLatestTime,
    exportedAt: card.remoteLatestTime,
  }
}
