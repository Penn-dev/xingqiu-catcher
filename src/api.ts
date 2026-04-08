import { AUTOMATION_CONSOLE_API } from '../shared/contracts.js'
import type {
  AppSettings,
  AuthSessionResponse,
  AuthStatusResponse,
  GroupDiscoveryResponse,
  GroupStatusCard,
  GroupStatusResponse,
  GroupSyncMode,
  GroupSyncResponse,
  ImportTopicsResponse,
  JobSnapshot,
  StartDownloadResponse,
} from '../shared/contracts.js'

const browserLocation = (() => {
  if (typeof globalThis !== 'object' || !('location' in globalThis)) {
    return null
  }

  const locationLike = (globalThis as { location?: { hostname?: string; protocol?: string } }).location
  if (!locationLike?.hostname) {
    return null
  }

  return locationLike
})()

const DIRECT_BACKEND_ORIGIN =
  browserLocation && (browserLocation.hostname === 'localhost' || browserLocation.hostname === '127.0.0.1')
    ? `${typeof browserLocation.protocol === 'string' ? browserLocation.protocol : 'http:'}//${browserLocation.hostname}:8787`
    : ''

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
  const finalInput =
    typeof input === 'string' && input.startsWith('/api/') && DIRECT_BACKEND_ORIGIN
      ? `${DIRECT_BACKEND_ORIGIN}${input}`
      : input

  const response = await fetch(finalInput, {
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
    return await requestJson<GroupStatusResponse>(AUTOMATION_CONSOLE_API.groupsStatus)
  } catch (error) {
    if (isNotFound(error)) {
      const legacy = await requestJson<GroupDiscoveryResponse>(AUTOMATION_CONSOLE_API.groups)
      return normalizeLegacyGroupResponse(legacy)
    }
    throw error
  }
}

export function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return requestJson<AuthStatusResponse>(AUTOMATION_CONSOLE_API.authStatus)
}

export function fetchAppSettings(): Promise<AppSettings> {
  return requestJson<AppSettings>(AUTOMATION_CONSOLE_API.appSettings)
}

export function saveAppSettings(payload: Partial<AppSettings>): Promise<AppSettings> {
  return requestJson<AppSettings>(AUTOMATION_CONSOLE_API.appSettings, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function startAuthSession(): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>(AUTOMATION_CONSOLE_API.authSession, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function fetchAuthSession(sessionId: string): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>(AUTOMATION_CONSOLE_API.authSessionById(sessionId))
}

export function syncGroup(
  groupId: string,
  payload: { groupName?: string; groupDescription?: string; mode?: GroupSyncMode; since?: string } = {},
): Promise<GroupSyncResponse> {
  return requestJson<GroupSyncResponse>(AUTOMATION_CONSOLE_API.groupSync(groupId), {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function cancelJob(jobId: string): Promise<JobSnapshot> {
  return requestJson<JobSnapshot>(AUTOMATION_CONSOLE_API.jobCancel(jobId), {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function cancelJobs(jobIds: string[]): Promise<JobSnapshot[]> {
  return requestJson<JobSnapshot[]>(AUTOMATION_CONSOLE_API.jobsCancel, {
    method: 'POST',
    body: JSON.stringify({ jobIds }),
  })
}

export function openGroupPageMode(groupId: string): Promise<void> {
  return requestJson<void>(AUTOMATION_CONSOLE_API.groupPageMode(groupId), {
    method: 'POST',
    body: JSON.stringify({}),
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
  return requestJson<JobSnapshot>(AUTOMATION_CONSOLE_API.job(jobId))
}

export function fetchJobs(jobIds: string[]): Promise<JobSnapshot[]> {
  return requestJson<JobSnapshot[]>(AUTOMATION_CONSOLE_API.jobsStatus, {
    method: 'POST',
    body: JSON.stringify({ jobIds }),
  })
}

export function openOutputDirectory(): Promise<void> {
  return requestJson<void>(AUTOMATION_CONSOLE_API.openOutput, { method: 'POST' })
}

export function openFileTarget(targetPath: string, selectFile = true): Promise<void> {
  return requestJson<void>(AUTOMATION_CONSOLE_API.openFile, {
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
