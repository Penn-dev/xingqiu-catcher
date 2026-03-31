import type {
  AuthSessionResponse,
  AuthStatusResponse,
  ConfigStatusResponse,
  ImportTopicsResponse,
  JobSnapshot,
  StartDownloadResponse,
} from '../shared/contracts'

async function requestJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
    ...init,
  })

  if (!response.ok) {
    const body = (await response.json().catch(() => ({ message: response.statusText }))) as { message?: string }
    throw new Error(body.message ?? `Request failed with status ${response.status}`)
  }

  if (response.status === 204) {
    return undefined as T
  }

  return (await response.json()) as T
}

export function fetchConfigStatus(): Promise<ConfigStatusResponse> {
  return requestJson<ConfigStatusResponse>('/api/config-status')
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
