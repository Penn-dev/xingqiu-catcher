export type TopicOwnerPayload = {
  name?: string
}

export type TopicImageVariantPayload = {
  url?: string
  width?: number
  height?: number
  size?: number
}

export type TopicImagePayload = {
  image_id?: string | number
  type?: string
  thumbnail?: TopicImageVariantPayload
  large?: TopicImageVariantPayload
  original?: TopicImageVariantPayload
}

export type TopicArticlePayload = {
  title?: string
  article_id?: string | number
  article_url?: string
  inline_article_url?: string
  markdown?: string
}

export type TopicFilePayload = {
  file_id?: string | number
  name?: string
  hash?: string
  size?: number
  duration?: number
  download_count?: number
  create_time?: string
  url?: string
  download_url?: string
}

export type TopicContentPayload = {
  text?: string
  owner?: TopicOwnerPayload
  images?: TopicImagePayload[]
  files?: TopicFilePayload[]
  task_id?: string | number
  task_uid?: string | number
  article?: TopicArticlePayload
}

export type LocalizedArticleReference = {
  url: string
  articleId: string
  title: string
  markdown: string
  markdownPath: string
  htmlPath: string
  relativePath: string
}

export type GroupSiteMetadata = {
  groupId: string
  groupName: string
  groupDescription?: string
}

export type GroupSiteExport = GroupSiteMetadata & {
  exportedAt: string
  total: number
  successful: number
  failed: number
}

export type SearchIndexEntry = {
  topicId: string
  title: string
  author: string
  excerpt: string
  publishTime: string
  year: string
  topicType: string
  htmlPath: string
}

export type PrefetchedTopicPayload = {
  topic_id?: string | number
  topic_uid?: string | number
  title?: string
  type?: string
  create_time?: string | number
  talk?: TopicContentPayload
  solution?: TopicContentPayload
  task?: TopicContentPayload
  question?: TopicContentPayload & {
    questionee?: TopicOwnerPayload
  }
  answer?: TopicContentPayload
  owner?: TopicOwnerPayload
}

export type ImportedTopic = {
  topicId: string
  url?: string
  titleHint?: string
  createTimeHint?: string
  prefetchedTopic?: PrefetchedTopicPayload
}

export type InvalidImportItem = {
  raw: string
  reason: string
}

export type ImportTopicsResponse = {
  topics: ImportedTopic[]
  invalidItems: InvalidImportItem[]
  duplicatesRemoved: number
}

export type DownloadRequest = {
  topics: ImportedTopic[]
}

export type DownloadResultStatus = 'success' | 'failed'
export type JobStatus = 'queued' | 'running' | 'success' | 'failed' | 'cancelled'
export type JobPhase =
  | 'queued'
  | 'waiting-slot'
  | 'checking-local'
  | 'fetching-topics'
  | 'downloading'
  | 'writing-output'
  | 'success'
  | 'failed'
  | 'cancelled'

export type DownloadResult = {
  topicId: string
  status: DownloadResultStatus
  title?: string
  author?: string
  excerpt?: string
  publishTime?: string
  topicType?: string
  url?: string
  filePath?: string
  htmlFilePath?: string
  reason?: string
}

export type JobSnapshot = {
  jobId: string
  status: JobStatus
  phase: JobPhase
  total: number
  discoveredPages?: number
  discoveredTopics?: number
  completed: number
  successful: number
  failed: number
  startedAt: string
  endedAt?: string
  outputDir: string
  error?: string
  results: DownloadResult[]
}

export type ConfigStatusResponse = {
  ready: boolean
  outputDir: string
  groupId?: string
  groupName?: string
  missing: string[]
}

export type StartDownloadResponse = {
  jobId: string
}

export type AuthStatusResponse = {
  loggedIn: boolean
  sessionAvailable: boolean
  source?: string
  updatedAt?: string
}

export type AuthSessionStatus = 'pending' | 'running' | 'success' | 'failed'

export type AuthSessionResponse = {
  sessionId: string
  status: AuthSessionStatus
  createdAt: string
  updatedAt: string
  error?: string
}

export type AutomationConsoleGroup = {
  groupId: string
  name: string
  description: string
  membership: 'joined' | 'managed'
  topicCount?: number
  remoteLatestTime?: string
}

export type GroupDiscoveryResponse = {
  joined: AutomationConsoleGroup[]
  managed: AutomationConsoleGroup[]
}

export type GroupLocalState = '未下载' | '已下载' | '可更新' | '已最新'

export type GroupStatusCard = {
  groupId: string
  name: string
  description: string
  membership: 'joined' | 'managed'
  localTopicCount: number
  remoteTopicCount?: number
  state: GroupLocalState
  localLatestTime?: string
  remoteLatestTime?: string
  exportedAt?: string
  localHomePath?: string
}

export type GroupStatusResponse = {
  joined: GroupStatusCard[]
  managed: GroupStatusCard[]
  updatedAt?: string
}

export type GroupSyncResponse = {
  jobId: string
}

export type GroupSyncMode = 'full' | 'incremental'

export type AppSettings = {
  preserveLogin: boolean
  maxConcurrentGroups: number
  autoRetryCount: number
  markdownOutputDir: string
  htmlOutputDir: string
}

export const AUTOMATION_CONSOLE_API = {
  authStatus: '/api/auth/status',
  authSession: '/api/auth/session',
  authSessionPattern: '/api/auth/session/:sessionId',
  authSessionById: (sessionId: string) => `/api/auth/session/${encodeURIComponent(sessionId)}`,
  appSettings: '/api/app-settings',
  groups: '/api/groups',
  groupsStatus: '/api/groups/status',
  groupSyncPattern: '/api/groups/:groupId/sync',
  groupSync: (groupId: string) => `/api/groups/${encodeURIComponent(groupId)}/sync`,
  jobCancelPattern: '/api/jobs/:jobId/cancel',
  jobCancel: (jobId: string) => `/api/jobs/${encodeURIComponent(jobId)}/cancel`,
  jobsStatus: '/api/jobs/status',
  jobsCancel: '/api/jobs/cancel',
  groupPageModePattern: '/api/groups/:groupId/page-mode',
  groupPageMode: (groupId: string) => `/api/groups/${encodeURIComponent(groupId)}/page-mode`,
  jobPattern: '/api/jobs/:jobId',
  job: (jobId: string) => `/api/jobs/${encodeURIComponent(jobId)}`,
  openOutput: '/api/open-output',
  openFile: '/api/open-file',
} as const

export const DESKTOP_PACKAGE_TARGETS = ['windows-installer', 'windows-portable'] as const
export const SKILL_PACKAGE_MODE = 'core-plus-skeleton' as const

export const PLANNED_PACKAGING_TARGETS = ['桌面应用（Tauri）', 'Codex Skill 封装'] as const
