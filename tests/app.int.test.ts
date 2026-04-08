import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:child_process', () => ({
  exec: vi.fn(() => {
    throw new Error('open failed')
  }),
}))

import { createApp } from '../server/create-app.js'
import type { RuntimeConfig } from '../server/config.js'
import { createLoginSyncService } from '../server/services/login-sync.js'
import type { ImportedTopic } from '../shared/contracts.js'

describe('createApp integration', () => {
  let tempDir: string
  let originalFetch: typeof fetch

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xingqiu-catcher-'))
    originalFetch = global.fetch
  })

  afterEach(async () => {
    global.fetch = originalFetch
    await fs.rm(tempDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('imports topics and completes a download job end-to-end', async () => {
    global.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          resp_data: {
            topic: {
              topic_id: '123456789',
              title: 'End to end topic',
              create_time: '2026-03-11T10:00:00.000Z',
              talk: {
                text: 'End to end topic\nBody content',
                owner: { name: 'Test Author' },
              },
            },
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )

    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '1',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const app = createApp(config)

    const importResponse = await request(app)
      .post('/api/import-topics')
      .send({ rawInput: 'https://t.zsxq.com/topic/123456789' })

    expect(importResponse.status).toBe(200)
    expect(importResponse.body.topics).toHaveLength(1)

    const downloadResponse = await request(app)
      .post('/api/download')
      .send({ topics: importResponse.body.topics })

    expect(downloadResponse.status).toBe(202)

    const jobId = downloadResponse.body.jobId as string
    let status = await request(app).get(`/api/jobs/${jobId}`)

    for (let attempt = 0; attempt < 60 && ['queued', 'running'].includes(status.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      status = await request(app).get(`/api/jobs/${jobId}`)
    }

    expect(status.body.status).toBe('success')
    expect(status.body.successful).toBe(1)

    const groupDir = path.join(tempDir, '1')
    const files = await fs.readdir(groupDir)
    expect(files).toContain('index.md')
    expect(files).toContain('index.json')
    expect(files).toContain('index.html')
    expect(files).toContain('assets')
    expect(files).toContain('posts')
    expect(files.some((file) => file.endsWith('.md') && file !== 'index.md')).toBe(true)
    const postsDir = path.join(groupDir, 'posts')
    const postFiles = await fs.readdir(postsDir)
    expect(postFiles.some((file) => file.endsWith('_123456789.html'))).toBe(true)
  })

  it('syncs a group directly and exports with overridden group metadata', async () => {
    global.fetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)

      if (url.includes('/groups/42/topics')) {
        if (url.includes('end_time=')) {
          return new Response(
            JSON.stringify({
              resp_data: {
                topics: [],
              },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }

        return new Response(
          JSON.stringify({
            resp_data: {
              topics: [
                {
                  topic_id: '101',
                  title: 'Synced topic',
                  create_time: '2026-03-30T10:00:00.000Z',
                  talk: {
                    text: 'Synced body',
                    owner: { name: 'Sync Author' },
                  },
                },
              ],
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }

      throw new Error(`unexpected fetch url: ${url}`)
    })

    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '42',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const app = createApp(config)

    const syncResponse = await request(app)
      .post('/api/groups/42/sync')
      .send({ groupName: 'Synced Group', groupDescription: 'Synced description' })

    expect(syncResponse.status).toBe(202)
    expect(syncResponse.body.jobId).toEqual(expect.any(String))

    const jobId = syncResponse.body.jobId as string
    let status = await request(app).get(`/api/jobs/${jobId}`)

    for (let attempt = 0; attempt < 60 && ['queued', 'running'].includes(status.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      status = await request(app).get(`/api/jobs/${jobId}`)
    }

    expect(status.body.status).toBe('success')

    const sitePath = path.join(tempDir, '42', 'site.json')
    const indexPath = path.join(tempDir, '42', 'index.html')
    const siteJson = JSON.parse(await fs.readFile(sitePath, 'utf8'))
    const indexHtml = await fs.readFile(indexPath, 'utf8')

    expect(siteJson.groupId).toBe('42')
    expect(siteJson.groupName).toBe('Synced Group')
    expect(siteJson.groupDescription).toBe('Synced description')
    expect(indexHtml).toContain('Synced Group')
  })

  it('returns a job id immediately before a slow group sync finishes loading topics', async () => {
    let releaseTopics: ((topics: ImportedTopic[]) => void) | undefined

    const groupSyncService = {
      fetchAllTopics: vi.fn(
        () =>
          new Promise<ImportedTopic[]>((resolve) => {
            releaseTopics = resolve
          }),
      ),
    }

    const app = createApp(buildConfig(tempDir), { groupSyncService })
    const responsePromise = request(app).post('/api/groups/42/sync').send({ groupName: 'Slow Group' })

    const response = await Promise.race([
      responsePromise,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('sync route timed out before returning job id')), 80)),
    ])

    expect(response.status).toBe(202)
    expect(response.body.jobId).toEqual(expect.any(String))
    expect(groupSyncService.fetchAllTopics).toHaveBeenCalledWith(
      '42',
      expect.objectContaining({
        mode: 'full',
        since: undefined,
      }),
    )
    expect(releaseTopics).toBeDefined()

    releaseTopics!([
      {
        topicId: 'deferred-topic',
        prefetchedTopic: {
          topic_id: 'deferred-topic',
          title: 'Deferred topic',
          create_time: '2026-03-31T10:00:00.000Z',
          talk: {
            text: 'Deferred body',
            owner: { name: 'Deferred Author' },
          },
        },
      },
    ])

    let status = await request(app).get(`/api/jobs/${response.body.jobId as string}`)
    for (let attempt = 0; attempt < 60 && ['queued', 'running'].includes(status.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      status = await request(app).get(`/api/jobs/${response.body.jobId as string}`)
    }

    expect(status.body.status).toBe('success')
  })

  it('passes incremental sync options to the group sync service', async () => {
    const groupSyncService = {
      fetchAllTopics: vi.fn(async () => [
        {
          topicId: 'incremental-topic',
          prefetchedTopic: {
            topic_id: 'incremental-topic',
            title: 'Incremental topic',
            create_time: '2026-03-31T10:00:00.000Z',
            talk: {
              text: 'Incremental body',
              owner: { name: 'Incremental Author' },
            },
          },
        },
      ]),
    }

    const app = createApp(buildConfig(tempDir), { groupSyncService })
    const response = await request(app).post('/api/groups/42/sync').send({
      groupName: 'Incremental Group',
      mode: 'incremental',
      since: '2026-03-30T10:00:00.000Z',
    })

    expect(response.status).toBe(202)
    expect(groupSyncService.fetchAllTopics).toHaveBeenCalledWith(
      '42',
      expect.objectContaining({
        mode: 'incremental',
        since: '2026-03-30T10:00:00.000Z',
      }),
    )

    let status = await request(app).get(`/api/jobs/${response.body.jobId as string}`)
    for (let attempt = 0; attempt < 60 && ['queued', 'running'].includes(status.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      status = await request(app).get(`/api/jobs/${response.body.jobId as string}`)
    }

    expect(status.body.status).toBe('success')
  })

  it('can cancel an existing job', async () => {
    let releaseTopics: ((topics: ImportedTopic[]) => void) | undefined

    const groupSyncService = {
      fetchAllTopics: vi.fn(
        (_groupId: string, { isCancelled }: { isCancelled: () => boolean }) =>
          new Promise<ImportedTopic[]>((resolve, reject) => {
            releaseTopics = (topics) => {
              try {
                if (isCancelled()) {
                  reject(new Error('任务已停止'))
                  return
                }
                resolve(topics)
              } catch (error) {
                reject(error)
              }
            }
          }),
      ),
    }

    const app = createApp(buildConfig(tempDir), { groupSyncService: groupSyncService as never })
    const response = await request(app).post('/api/groups/42/sync').send({ groupName: 'Cancelable Group' })
    expect(response.status).toBe(202)

    const cancelResponse = await request(app).post(`/api/jobs/${response.body.jobId as string}/cancel`).send({})
    expect(cancelResponse.status).toBe(200)
    expect(cancelResponse.body.phase).toBe('cancelled')

    releaseTopics?.([
      {
        topicId: 'late-topic',
      },
    ])

    let status = await request(app).get(`/api/jobs/${response.body.jobId as string}`)
    for (let attempt = 0; attempt < 60 && ['queued', 'running'].includes(status.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      status = await request(app).get(`/api/jobs/${response.body.jobId as string}`)
    }

    expect(status.body.status).toBe('cancelled')
    expect(status.body.error).toBe('任务已停止')
  })

  it('returns a compact job snapshot payload for polling', async () => {
    global.fetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)

      if (url.includes('/groups/42/topics')) {
        if (url.includes('end_time=')) {
          return new Response(
            JSON.stringify({
              resp_data: {
                topics: [],
              },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }

        return new Response(
          JSON.stringify({
            resp_data: {
              topics: Array.from({ length: 30 }, (_, index) => ({
                topic_id: `topic-${index + 1}`,
                title: `Compact topic ${index + 1}`,
                create_time: '2026-03-30T10:00:00.000Z',
                talk: {
                  text: `Compact body ${index + 1}`,
                  owner: { name: 'Compact Author' },
                },
              })),
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }

      throw new Error(`unexpected fetch url: ${url}`)
    })

    const app = createApp(buildConfig(tempDir))
    const syncResponse = await request(app).post('/api/groups/42/sync').send({ groupName: 'Compact Group' })
    expect(syncResponse.status).toBe(202)

    let status = await request(app).get(`/api/jobs/${syncResponse.body.jobId as string}`)
    for (let attempt = 0; attempt < 100 && ['queued', 'running'].includes(status.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      status = await request(app).get(`/api/jobs/${syncResponse.body.jobId as string}`)
    }

    expect(status.body.status).toBe('success')
    expect(status.body.total).toBe(30)
    expect(status.body.completed).toBe(30)
    expect(status.body.results).toHaveLength(20)
    expect(status.body.results[0].topicId).toBe('topic-11')
    expect(status.body.results[19].topicId).toBe('topic-30')
  })

  it('rejects an invalid sync group id before starting a job', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '42',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const app = createApp(config)
    const response = await request(app).post('/api/groups/abc/sync').send({ groupName: 'Invalid' })

    expect(response.status).toBe(400)
    expect(response.body.message).toContain('groupId')
  })

  it('returns a JSON error when open-file helper fails internally', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '1',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const app = createApp(config)
    const response = await request(app).post('/api/open-file').send({ path: tempDir, selectFile: true })

    expect(response.status).toBe(500)
    expect(response.body.message).toContain('open failed')
  })

  it('expands topic-list URL arrays into merged and deduped topics during import', async () => {
    global.fetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      const payload =
        url.includes('end_time=2025-12-03')
          ? {
              resp_data: {
                topics: [
                  {
                    topic_id: '55188584222188540',
                    title: 'OpenClaw',
                    create_time: '2026-03-10T10:00:00.000Z',
                    talk: { text: 'A', owner: { name: 'Author A' } },
                  },
                  {
                    topic_id: '45811512444824520',
                    title: 'Second topic',
                    create_time: '2026-03-09T10:00:00.000Z',
                    talk: { text: 'B', owner: { name: 'Author B' } },
                  },
                ],
              },
            }
          : {
              resp_data: {
                topics: [
                  {
                    topic_id: '55188584222188540',
                    title: 'OpenClaw',
                    create_time: '2026-03-10T10:00:00.000Z',
                    talk: { text: 'A', owner: { name: 'Author A' } },
                  },
                ],
              },
            }

      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: '',
        groupId: '48884222841448',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const app = createApp(config)

    const rawInput = JSON.stringify([
      'https://api.zsxq.com/v2/groups/48884222841448/topics?scope=all&count=20',
      'https://api.zsxq.com/v2/groups/48884222841448/topics?scope=all&count=20&end_time=2025-12-03T17%3A17%3A54.721%2B0800',
    ])

    const importResponse = await request(app).post('/api/import-topics').send({ rawInput })

    expect(importResponse.status).toBe(200)
    expect(importResponse.body.invalidItems).toHaveLength(0)
    expect(importResponse.body.topics).toHaveLength(2)
    expect(importResponse.body.duplicatesRemoved).toBe(1)
    expect(importResponse.body.topics.map((topic: { topicId: string }) => topic.topicId)).toEqual([
      '55188584222188540',
      '45811512444824520',
    ])
  })

  it('creates and polls an auth session', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      runtimeCredentialsPath: path.join(tempDir, '.local', 'credentials.json'),
      zsxq: {
        accessToken: undefined,
        sessionId: '',
        groupId: '48884222841448',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const loginSyncService = createLoginSyncService({
      credentialsFilePath: config.runtimeCredentialsPath ?? path.join(tempDir, '.local', 'credentials.json'),
      browserAdapter: {
        async runLoginFlow() {
          return { accessToken: 'token', sessionId: 'session' }
        },
      },
    })

    const app = createApp(config, { loginSyncService })

    const createResponse = await request(app).post('/api/auth/session').send({})
    expect(createResponse.status).toBe(201)
    expect(createResponse.body.status).toBe('pending')

    let sessionResponse = await request(app).get(`/api/auth/session/${createResponse.body.sessionId as string}`)
    for (let attempt = 0; attempt < 60 && ['pending', 'running'].includes(sessionResponse.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      sessionResponse = await request(app).get(`/api/auth/session/${createResponse.body.sessionId as string}`)
    }

    expect(sessionResponse.status).toBe(200)
    expect(sessionResponse.body.status).toBe('success')

    const statusResponse = await request(app).get('/api/auth/status')
    expect(statusResponse.status).toBe(200)
    expect(statusResponse.body.loggedIn).toBe(true)
    expect(statusResponse.body.sessionAvailable).toBe(true)
  })

  it('returns joined and managed groups after login', async () => {
    global.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          resp_data: {
            groups: [
              { group_id: '1', name: 'Joined group', role: 'member', description: 'A' },
              { group_id: '2', name: 'Managed group', role: 'admin', description: 'B' },
            ],
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )

    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '1',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const app = createApp(config)

    const response = await request(app).get('/api/groups')

    expect(response.status).toBe(200)
    expect(response.body.joined.map((group: { groupId: string }) => group.groupId)).toEqual(['1'])
    expect(response.body.managed.map((group: { groupId: string }) => group.groupId)).toEqual(['2'])
  })

  it('returns combined status cards for joined and managed groups', async () => {
    global.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          resp_data: {
            groups: [
              {
                group_id: '1',
                name: 'Joined group',
                role: 'member',
                description: 'A',
                topic_count: 2,
                latest_topic_time: '2026-03-31T10:00:00.000Z',
              },
              {
                group_id: '2',
                name: 'Managed group',
                role: 'admin',
                description: 'B',
                topic_count: 4,
              },
              {
                group_id: '3',
                name: 'Undownloaded group',
                role: 'member',
                description: 'C',
                topic_count: 1,
                latest_topic_time: '2026-03-31T11:00:00.000Z',
              },
              {
                group_id: '4',
                name: 'Time only group',
                role: 'member',
                description: 'D',
                latest_topic_time: '2026-03-31T10:00:00.000Z',
              },
            ],
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )

    await writeLocalExport(tempDir, '1', {
      total: 2,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndexTimes: ['2026-03-31T09:00:00.000Z', '2026-03-31T10:00:00.000Z'],
    })
    await writeLocalExport(tempDir, '2', {
      total: 4,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndexTimes: ['2026-03-31T07:00:00.000Z', '2026-03-31T08:00:00.000Z', '2026-03-31T09:00:00.000Z', '2026-03-31T10:00:00.000Z'],
    })
    await writeLocalExport(tempDir, '4', {
      total: 2,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndexTimes: ['2026-03-31T09:00:00.000Z', '2026-03-31T10:00:00.000Z'],
    })

    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '1',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const app = createApp(config)
    const response = await request(app).get('/api/groups/status')

    expect(response.status).toBe(200)
    expect(response.body.joined).toHaveLength(3)
    expect(response.body.joined[0]).toMatchObject({
      groupId: '1',
      state: '已最新',
      localTopicCount: 2,
      remoteTopicCount: 2,
      localLatestTime: '2026-03-31T10:00:00.000Z',
      remoteLatestTime: '2026-03-31T10:00:00.000Z',
    })
    expect(response.body.joined[1]).toMatchObject({
      groupId: '3',
      state: '未下载',
      localTopicCount: 0,
      remoteTopicCount: 1,
      remoteLatestTime: '2026-03-31T11:00:00.000Z',
    })
    expect(response.body.joined[2]).toMatchObject({
      groupId: '4',
      state: '已最新',
      localTopicCount: 2,
      localLatestTime: '2026-03-31T10:00:00.000Z',
      remoteLatestTime: '2026-03-31T10:00:00.000Z',
    })
    expect(response.body.joined[2].remoteTopicCount).toBeUndefined()
    expect(response.body.managed).toHaveLength(1)
    expect(response.body.managed[0]).toMatchObject({
      groupId: '2',
      state: '已下载',
      localTopicCount: 4,
      remoteTopicCount: 4,
      localLatestTime: '2026-03-31T10:00:00.000Z',
    })
  })

  it('returns 401 for /api/groups when discovery authentication fails', async () => {
    global.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: 'auth failed' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const app = createApp(buildConfig(tempDir))
    const response = await request(app).get('/api/groups')

    expect(response.status).toBe(401)
    expect(response.body.message).toContain('登录态失效')
  })

  it('returns 429 for /api/groups/status when discovery is rate limited', async () => {
    global.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('too many requests from upstream', {
        status: 429,
        headers: { 'Content-Type': 'text/plain' },
      }),
    )

    const app = createApp(buildConfig(tempDir))
    const response = await request(app).get('/api/groups/status')

    expect(response.status).toBe(429)
    expect(response.body.message).toContain('触发限流')
  })

  it('reads and updates application settings', async () => {
    const app = createApp(buildConfig(tempDir))

    const readResponse = await request(app).get('/api/app-settings')
    expect(readResponse.status).toBe(200)
    expect(readResponse.body.maxConcurrentGroups).toBe(2)
    expect(readResponse.body.preserveLogin).toBe(true)

    const updateResponse = await request(app).post('/api/app-settings').send({
      preserveLogin: false,
      maxConcurrentGroups: 3,
      autoRetryCount: 1,
      markdownOutputDir: path.join(tempDir, 'custom-md'),
      htmlOutputDir: path.join(tempDir, 'custom-html'),
    })

    expect(updateResponse.status).toBe(200)
    expect(updateResponse.body.preserveLogin).toBe(false)
    expect(updateResponse.body.maxConcurrentGroups).toBe(3)
    expect(updateResponse.body.autoRetryCount).toBe(1)
    expect(updateResponse.body.markdownOutputDir).toBe(path.join(tempDir, 'custom-md'))
    expect(updateResponse.body.htmlOutputDir).toBe(path.join(tempDir, 'custom-html'))
  })

  it('uses updated retry settings when syncing a group', async () => {
    let firstPageAttempts = 0

    global.fetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)

      if (url.includes('/groups/42/topics')) {
        if (url.includes('end_time=')) {
          return new Response(
            JSON.stringify({
              resp_data: {
                topics: [],
              },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }

        firstPageAttempts += 1
        if (firstPageAttempts === 1) {
          return new Response(JSON.stringify({ message: 'temporary failure' }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          })
        }

        return new Response(
          JSON.stringify({
            resp_data: {
              topics: [
                {
                  topic_id: 'topic-1',
                  title: 'Retried topic',
                  create_time: '2026-03-31T10:00:00.000Z',
                  talk: {
                    text: 'Recovered after retry',
                    owner: { name: 'Retry Author' },
                  },
                },
              ],
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }

      throw new Error(`unexpected fetch url: ${url}`)
    })

    const app = createApp(buildConfig(tempDir), { groupSyncRetryDelayMs: 0 })

    const settingsResponse = await request(app).post('/api/app-settings').send({
      autoRetryCount: 1,
    })
    expect(settingsResponse.status).toBe(200)

    const syncResponse = await request(app)
      .post('/api/groups/42/sync')
      .send({ groupName: 'Retry Group', groupDescription: 'Retry description' })

    expect(syncResponse.status).toBe(202)

    let jobResponse = await request(app).get(`/api/jobs/${syncResponse.body.jobId as string}`)
    for (let attempt = 0; attempt < 60 && ['queued', 'running'].includes(jobResponse.body.status); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      jobResponse = await request(app).get(`/api/jobs/${syncResponse.body.jobId as string}`)
    }

    expect(firstPageAttempts).toBe(2)
    expect(jobResponse.body.status).toBe('success')
  })

  it('opens a group in page fallback mode through the backend helper', async () => {
    const openGroupPage = vi.fn().mockResolvedValue(undefined)
    const app = createApp(buildConfig(tempDir), {
      pageFallbackService: {
        openGroupPage,
      },
    })

    const response = await request(app).post('/api/groups/48884222841448/page-mode').send({})

    expect(response.status).toBe(204)
    expect(openGroupPage).toHaveBeenCalledWith('48884222841448')
  })

  it('returns multiple job snapshots from the batch status endpoint', async () => {
    const app = createApp(buildConfig(tempDir))

    const first = await request(app).post('/api/download').send({
      topics: [{ topicId: 'topic-1', prefetchedTopic: { topic_id: 'topic-1', talk: { text: 'A', owner: { name: 'A' } } } }],
    })
    const second = await request(app).post('/api/download').send({
      topics: [{ topicId: 'topic-2', prefetchedTopic: { topic_id: 'topic-2', talk: { text: 'B', owner: { name: 'B' } } } }],
    })

    const response = await request(app).post('/api/jobs/status').send({
      jobIds: [first.body.jobId as string, second.body.jobId as string],
    })

    expect(response.status).toBe(200)
    expect(response.body).toHaveLength(2)
    expect(response.body.map((snapshot: { jobId: string }) => snapshot.jobId).sort()).toEqual(
      [first.body.jobId as string, second.body.jobId as string].sort(),
    )

    for (const jobId of [first.body.jobId as string, second.body.jobId as string]) {
      let status = await request(app).get(`/api/jobs/${jobId}`)
      for (let attempt = 0; attempt < 60 && ['queued', 'running'].includes(status.body.status); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        status = await request(app).get(`/api/jobs/${jobId}`)
      }

      expect(status.body.status).toBe('success')
    }
  })

  it('can cancel multiple jobs in a single request', async () => {
    let releaseTopics: (() => void) | undefined

    const groupSyncService = {
      fetchAllTopics: vi.fn(
        () =>
          new Promise<ImportedTopic[]>((resolve) => {
            releaseTopics = () => resolve([{ topicId: 'late-topic' }])
          }),
      ),
    }

    const app = createApp(buildConfig(tempDir), { groupSyncService: groupSyncService as never })
    const first = await request(app).post('/api/groups/42/sync').send({ groupName: 'A' })
    const second = await request(app).post('/api/groups/43/sync').send({ groupName: 'B' })

    const cancelResponse = await request(app).post('/api/jobs/cancel').send({
      jobIds: [first.body.jobId as string, second.body.jobId as string],
    })

    expect(cancelResponse.status).toBe(200)
    expect(cancelResponse.body).toHaveLength(2)
    expect(cancelResponse.body.every((snapshot: { phase: string }) => snapshot.phase === 'cancelled')).toBe(true)

    releaseTopics?.()
  })
})

function buildConfig(outputDir: string): RuntimeConfig {
  return {
    port: 8787,
    outputDir,
    appSettingsPath: path.join(outputDir, '.local', 'app-settings.json'),
    appSettings: {
      preserveLogin: true,
      maxConcurrentGroups: 2,
      autoRetryCount: 2,
      markdownOutputDir: path.join(outputDir, 'markdown'),
      htmlOutputDir: path.join(outputDir, 'html'),
    },
    zsxq: {
      accessToken: 'token',
      sessionId: 'session',
      groupId: '1',
      apiBaseUrl: 'https://api.zsxq.com/v2',
      requestDelayMs: 0,
      concurrency: 1,
    },
  }
}

async function writeLocalExport(
  outputDir: string,
  groupId: string,
  options: {
    total: number
    exportedAt: string
    searchIndexTimes: string[]
  },
) {
  const groupDir = path.join(outputDir, groupId)
  await fs.mkdir(groupDir, { recursive: true })
  await fs.writeFile(
    path.join(groupDir, 'site.json'),
    JSON.stringify({
      groupId,
      groupName: groupId,
      exportedAt: options.exportedAt,
      total: options.total,
      successful: options.total,
      failed: 0,
    }),
    'utf8',
  )
  await fs.writeFile(
    path.join(groupDir, 'search-index.json'),
    JSON.stringify(
      options.searchIndexTimes.map((publishTime, index) => ({
        topicId: `${groupId}-${index + 1}`,
        title: `Topic ${index + 1}`,
        author: 'Author',
        excerpt: '',
        publishTime,
        year: publishTime.slice(0, 4),
        topicType: 'talk',
        htmlPath: `./posts/${groupId}-${index + 1}.html`,
      })),
    ),
    'utf8',
  )
  await fs.writeFile(path.join(groupDir, 'index.html'), '<!doctype html>', 'utf8')
}
