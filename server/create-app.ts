import { exec } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

import cors from 'cors'
import express from 'express'
import { z } from 'zod'

import { readConfig, getMissingEnv, type RuntimeConfig } from './config.js'
import { createAppSettingsService } from './services/app-settings.js'
import { createGroupDiscoveryService } from './services/group-discovery.js'
import { createGroupStatusService } from './services/group-status.js'
import { createGroupSyncService, type GroupSyncService } from './services/group-sync.js'
import { normalizeImportedTopics, extractGroupTopicsApiUrls, GROUP_TOPICS_URL_MARKER } from './services/import-normalizer.js'
import { createJobRunner } from './services/job-runner.js'
import { createLoginSyncService, type LoginSyncService } from './services/login-sync.js'
import { createPageFallbackService, type PageFallbackService } from './services/page-fallback.js'
import { createZsxqClient } from './services/zsxq-client.js'
import { AUTOMATION_CONSOLE_API, type GroupSyncMode, type ImportedTopic } from '../shared/contracts.js'

const openExec = promisify(exec)
const prefetchedTopicSchema = z.object({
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
}).passthrough()

type CreateAppOptions = {
  loginSyncService?: LoginSyncService
  pageFallbackService?: PageFallbackService
  groupSyncService?: GroupSyncService
  groupSyncRetryDelayMs?: number
}

export function createApp(config: RuntimeConfig = readConfig(), options: CreateAppOptions = {}) {
  const app = express()
  const jobRunner = createJobRunner(config)
  const zsxqClient = createZsxqClient(config)
  const groupDiscoveryService = createGroupDiscoveryService(config)
  const appSettingsDefaults = config.appSettings ?? {
    preserveLogin: true,
    maxConcurrentGroups: 2,
    autoRetryCount: 2,
    markdownOutputDir: config.outputDir,
    htmlOutputDir: config.outputDir,
  }
  const appSettingsService = createAppSettingsService({
    filePath: config.appSettingsPath ?? path.resolve(process.cwd(), '.local', 'app-settings.json'),
    defaults: appSettingsDefaults,
  })
  const runtimeCredentialsPath = config.runtimeCredentialsPath ?? path.resolve(process.cwd(), '.local', 'credentials.json')
  const loginSyncService =
    options.loginSyncService ??
    createLoginSyncService({
      credentialsFilePath: runtimeCredentialsPath,
      onCredentialsSynced(credentials) {
        config.zsxq.accessToken = credentials.accessToken
        config.zsxq.sessionId = credentials.sessionId
      },
    })
  const pageFallbackService =
    options.pageFallbackService ??
    createPageFallbackService({
      credentialsFilePath: runtimeCredentialsPath,
    })
  const groupStatusService = createGroupStatusService(async () => (await appSettingsService.read()).htmlOutputDir)
  const groupSyncService =
    options.groupSyncService ??
    createGroupSyncService(buildGroupTopicPageFetcher(config, zsxqClient), {
      readSettings: () => appSettingsService.read(),
      retryDelayMs: options.groupSyncRetryDelayMs,
    })

  app.use(cors())
  app.use(express.json({ limit: '5mb' }))

  app.get('/api/config-status', (_request, response) => {
    const missing = getMissingEnv(config)
    response.json({
      ready: missing.length === 0,
      groupId: config.zsxq.groupId,
      groupName: config.zsxq.groupName,
      outputDir: config.outputDir,
      missing,
    })
  })

  app.post('/api/import-topics', asyncHandler(async (request, response) => {
    const bodySchema = z.object({
      rawInput: z.string().default(''),
    })

    const payload = bodySchema.parse(request.body)
    const normalized = normalizeImportedTopics(payload.rawInput)
    const listUrls = extractGroupTopicsApiUrls(payload.rawInput)

    let expandedTopics: ImportedTopic[] = []
    if (listUrls.length > 0) {
      for (const listUrl of listUrls) {
        const topics = await zsxqClient.fetchTopicsFromListUrl(listUrl)
        expandedTopics = expandedTopics.concat(topics)
      }
    }

    const deduped = new Map<string, ImportedTopic>()
    for (const topic of [...expandedTopics, ...normalized.topics]) {
      if (!deduped.has(topic.topicId)) {
        deduped.set(topic.topicId, topic)
      }
    }

    const finalTopics = Array.from(deduped.values())

    response.json({
      topics: finalTopics,
      invalidItems: normalized.invalidItems.filter((item) => item.reason !== GROUP_TOPICS_URL_MARKER),
      duplicatesRemoved:
        normalized.duplicatesRemoved +
        expandedTopics.length +
        normalized.topics.length -
        deduped.size,
    })
  }))

  app.post('/api/download', asyncHandler(async (request, response) => {
    const bodySchema = z.object({
      topics: z.array(
        z.object({
          topicId: z.string().min(1),
          url: z.string().optional(),
          titleHint: z.string().optional(),
          createTimeHint: z.string().optional(),
          prefetchedTopic: prefetchedTopicSchema.optional(),
        }),
      ),
    })

    const payload = bodySchema.parse(request.body)
    const jobId = await jobRunner.start(payload.topics as ImportedTopic[])
    response.status(202).json({ jobId })
  }))

  app.post(AUTOMATION_CONSOLE_API.groupSyncPattern, async (request, response, next) => {
    try {
      const paramsSchema = z.object({
        groupId: z.string().regex(/^\d+$/, '星球 ID 只能包含数字。'),
      })
      const bodySchema = z.object({
        groupName: z.string().optional(),
        groupDescription: z.string().optional(),
        mode: z.enum(['full', 'incremental']).optional(),
        since: z.string().optional(),
      })

      const params = paramsSchema.parse(request.params)
      const payload = bodySchema.parse(request.body)
      const mode = resolveSyncMode(payload.mode, payload.since)
      const jobId = await jobRunner.startDeferred(
        ({ setPhase, setDiscoveryProgress, isCancelled }) =>
          groupSyncService.fetchAllTopics(params.groupId, {
            mode,
            since: payload.since,
            isCancelled,
            onPhaseChange: setPhase,
            onDiscoveryProgress: setDiscoveryProgress,
          }),
        {
        groupIdOverride: params.groupId,
        groupNameOverride: payload.groupName,
        groupDescriptionOverride: payload.groupDescription,
        },
      )

      response.status(202).json({ jobId })
    } catch (error) {
      next(error)
    }
  })

  app.post(AUTOMATION_CONSOLE_API.jobCancelPattern, (request, response) => {
    const snapshot = jobRunner.cancel(request.params.jobId)
    if (!snapshot) {
      response.status(404).json({ message: '未找到任务。' })
      return
    }

    response.json(serializeJobSnapshot(snapshot))
  })

  app.post(AUTOMATION_CONSOLE_API.jobsCancel, (request, response) => {
    const bodySchema = z.object({
      jobIds: z.array(z.string().min(1)).max(200),
    })

    const payload = bodySchema.parse(request.body)
    const snapshots = payload.jobIds
      .map((jobId) => jobRunner.cancel(jobId))
      .filter((snapshot): snapshot is NonNullable<typeof snapshot> => Boolean(snapshot))
      .map(serializeJobSnapshot)

    response.json(snapshots)
  })

  app.post(AUTOMATION_CONSOLE_API.groupPageModePattern, async (request, response, next) => {
    try {
      const paramsSchema = z.object({
        groupId: z.string().regex(/^\d+$/, '星球 ID 只能包含数字。'),
      })

      const params = paramsSchema.parse(request.params)
      await pageFallbackService.openGroupPage(params.groupId)
      response.status(204).send()
    } catch (error) {
      next(error)
    }
  })

  app.get(AUTOMATION_CONSOLE_API.appSettings, async (_request, response, next) => {
    try {
      response.json(await appSettingsService.read())
    } catch (error) {
      next(error)
    }
  })

  app.post(AUTOMATION_CONSOLE_API.appSettings, async (request, response, next) => {
    try {
      const bodySchema = z.object({
        preserveLogin: z.boolean().optional(),
        maxConcurrentGroups: z.number().int().min(1).max(6).optional(),
        autoRetryCount: z.number().int().min(0).max(5).optional(),
        markdownOutputDir: z.string().min(1).optional(),
        htmlOutputDir: z.string().min(1).optional(),
      })

      const settings = await appSettingsService.save(bodySchema.parse(request.body))
      config.appSettings = settings
      response.json(settings)
    } catch (error) {
      next(error)
    }
  })

  app.get(AUTOMATION_CONSOLE_API.jobPattern, (request, response) => {
    const snapshot = jobRunner.get(request.params.jobId)
    if (!snapshot) {
      response.status(404).json({ message: '未找到任务。' })
      return
    }

    response.json(serializeJobSnapshot(snapshot))
  })

  app.post(AUTOMATION_CONSOLE_API.jobsStatus, (request, response) => {
    const bodySchema = z.object({
      jobIds: z.array(z.string().min(1)).max(200),
    })

    const payload = bodySchema.parse(request.body)
    const snapshots = payload.jobIds
      .map((jobId) => jobRunner.get(jobId))
      .filter((snapshot): snapshot is NonNullable<typeof snapshot> => Boolean(snapshot))
      .map(serializeJobSnapshot)

    response.json(snapshots)
  })

  app.post(AUTOMATION_CONSOLE_API.openOutput, asyncHandler(async (_request, response) => {
    await openDirectory(config.outputDir)
    response.status(204).send()
  }))

  app.post(AUTOMATION_CONSOLE_API.openFile, asyncHandler(async (request, response) => {
    const bodySchema = z.object({
      path: z.string().min(1),
      selectFile: z.boolean().optional().default(true),
    })

    const payload = bodySchema.parse(request.body)
    await openFileTarget(payload.path, payload.selectFile)
    response.status(204).send()
  }))

  app.get(AUTOMATION_CONSOLE_API.authStatus, async (_request, response, next) => {
    try {
      response.json(await loginSyncService.getAuthStatus())
    } catch (error) {
      next(error)
    }
  })

  app.get(AUTOMATION_CONSOLE_API.groups, async (_request, response, next) => {
    try {
      response.json(await groupDiscoveryService.listGroups())
    } catch (error) {
      next(error)
    }
  })

  app.get(AUTOMATION_CONSOLE_API.groupsStatus, async (_request, response, next) => {
    try {
      const groups = await groupDiscoveryService.listGroups()
      response.json(await groupStatusService.buildGroupStatusResponse(groups))
    } catch (error) {
      next(error)
    }
  })

  app.post(AUTOMATION_CONSOLE_API.authSession, async (_request, response, next) => {
    try {
      const session = loginSyncService.createSession()
      setTimeout(() => {
        void loginSyncService.launchSession(session.sessionId)
      }, 0)
      response.status(201).json(session)
    } catch (error) {
      next(error)
    }
  })

  app.get(AUTOMATION_CONSOLE_API.authSessionPattern, async (request, response, next) => {
    try {
      const session = loginSyncService.getSession(request.params.sessionId)
      if (!session) {
        response.status(404).json({ message: '未找到登录会话。' })
        return
      }

      response.json(session)
    } catch (error) {
      next(error)
    }
  })

  app.use((error: unknown, _request: express.Request, response: express.Response, next: express.NextFunction) => {
    void next
    const message = error instanceof Error ? error.message : '服务器发生未知错误。'
    const statusCode =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : error instanceof z.ZodError
          ? 400
          : 500

    response.status(statusCode).json({ message })
  })

  return app
}

function asyncHandler(handler: (request: express.Request, response: express.Response) => Promise<void>) {
  return (request: express.Request, response: express.Response, next: express.NextFunction) => {
    void handler(request, response).catch(next)
  }
}

async function openDirectory(directory: string): Promise<void> {
  const quoted = `"${directory}"`
  if (process.platform === 'win32') {
    await openExec(`start "" ${quoted}`, { shell: 'cmd.exe' })
    return
  }

  if (process.platform === 'darwin') {
    await openExec(`open ${quoted}`)
    return
  }

  await openExec(`xdg-open ${quoted}`)
}

async function openFileTarget(targetPath: string, selectFile: boolean): Promise<void> {
  const resolvedPath = path.resolve(targetPath)

  if (process.platform === 'win32') {
    const normalizedPath = resolvedPath.replace(/\//g, '\\')
    if (selectFile) {
      await openExec(`explorer.exe /select,"${normalizedPath}"`)
      return
    }

    await openExec(`start "" "${normalizedPath}"`, { shell: 'cmd.exe' })
    return
  }

  const directory = selectFile ? path.dirname(resolvedPath) : resolvedPath
  await openDirectory(directory)
}

function serializeJobSnapshot(snapshot: NonNullable<ReturnType<ReturnType<typeof createJobRunner>['get']>>) {
  return {
    ...snapshot,
    results: snapshot.results.slice(-20),
  }
}

function buildGroupTopicPageFetcher(config: RuntimeConfig, zsxqClient: ReturnType<typeof createZsxqClient>) {
  return async (groupId: string, cursor?: string) => {
    const listUrl = buildGroupTopicsUrl(config.zsxq.apiBaseUrl, groupId, cursor)
    const topics = await zsxqClient.fetchTopicsFromListUrl(listUrl)
    return {
      topics,
      nextCursor: deriveNextCursor(topics.at(-1)?.createTimeHint),
    }
  }
}

function buildGroupTopicsUrl(apiBaseUrl: string, groupId: string, cursor?: string): string {
  const url = new URL(`${apiBaseUrl}/groups/${groupId}/topics`)
  url.searchParams.set('scope', 'all')
  url.searchParams.set('count', '20')
  if (cursor) {
    url.searchParams.set('end_time', cursor)
  }
  return url.toString()
}

function deriveNextCursor(createTimeHint?: string): string | undefined {
  if (!createTimeHint) {
    return undefined
  }

  const parsed = new Date(createTimeHint)
  const time = parsed.getTime()
  if (Number.isNaN(time)) {
    return undefined
  }

  return new Date(time - 1).toISOString().replace('Z', '+0000')
}

function resolveSyncMode(mode: GroupSyncMode | undefined, since: string | undefined): GroupSyncMode {
  if (mode === 'incremental' && typeof since === 'string' && since.trim()) {
    return 'incremental'
  }

  return 'full'
}
