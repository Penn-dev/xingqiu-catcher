import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { RuntimeConfig } from '../server/config.js'
import { createJobRunner } from '../server/services/job-runner.js'
import type { ImportedTopic } from '../shared/contracts.js'

describe('job runner', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xingqiu-job-runner-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('writes site metadata and uses the group name on index pages', async () => {
    const config = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '48884222841448',
        groupName: '小七姐 Prompt 提示词',
        groupDescription: '关于提示词、AI 工作流与知识整理的归档。',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    } as unknown as RuntimeConfig

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
    )

    const jobId = await runner.start([
      {
        topicId: '4844528852881528',
        titleHint: '手动引用文章测试',
        createTimeHint: '2024-05-12T20:03:38.088+0800',
        prefetchedTopic: {
          topic_id: '4844528852881528',
          topic_uid: '4844528852881528',
          title: '手动引用文章测试',
          type: 'solution',
          create_time: '2024-05-12T20:03:38.088+0800',
          solution: {
            owner: { name: '无上' },
            text: '正文内容',
          },
        },
      },
    ])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')

        const sitePath = path.join(tempDir, '48884222841448', 'site.json')
        const indexPath = path.join(tempDir, '48884222841448', 'index.html')
        const indexMarkdownPath = path.join(tempDir, '48884222841448', 'index.md')
        const searchIndexPath = path.join(tempDir, '48884222841448', 'search-index.json')
        const libraryIndexPath = path.join(tempDir, 'index.html')
        const groupsJsonPath = path.join(tempDir, 'groups.json')
        const siteJson = JSON.parse(await fs.readFile(sitePath, 'utf8'))
        const indexHtml = await fs.readFile(indexPath, 'utf8')
        const indexMarkdown = await fs.readFile(indexMarkdownPath, 'utf8')
        const searchIndex = JSON.parse(await fs.readFile(searchIndexPath, 'utf8'))
        const libraryHtml = await fs.readFile(libraryIndexPath, 'utf8')
        const groupsJson = JSON.parse(await fs.readFile(groupsJsonPath, 'utf8'))

        expect(siteJson.groupName).toBe('小七姐 Prompt 提示词')
        expect(siteJson.groupId).toBe('48884222841448')
        expect(indexHtml).toContain('小七姐 Prompt 提示词')
        expect(indexMarkdown).toContain('小七姐 Prompt 提示词 Capture Index')
        expect(indexMarkdown).not.toContain('# 48884222841448 Capture Index')
        expect(indexHtml).not.toContain('<h1>48884222841448</h1>')
        expect(path.basename(snapshot.results[0]?.filePath ?? '')).toBe('20240512_手动引用文章测试.md')
        expect(path.basename(snapshot.results[0]?.htmlFilePath ?? '')).toBe('20240512_4844528852881528.html')
        expect(searchIndex).toHaveLength(1)
        expect(libraryHtml).toContain('./48884222841448/index.html')
        expect(groupsJson).toHaveLength(1)
        expect(groupsJson[0].groupId).toBe('48884222841448')
        expect(searchIndex[0]).toMatchObject({
          topicId: '4844528852881528',
          title: '手动引用文章测试',
          author: '无上',
          year: '2024',
          topicType: 'solution',
        })
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('job did not finish in time')
  })

  it('uses group overrides for output paths and site metadata', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '123',
        groupName: 'Original Group',
        groupDescription: 'Original description',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
    )

    const jobId = await runner.start(
      [
        {
          topicId: 'topic-1',
          prefetchedTopic: {
            topic_id: 'topic-1',
            title: 'Override topic',
            create_time: '2026-03-31T10:00:00.000Z',
            talk: {
              text: 'Override body',
              owner: { name: 'Override Author' },
            },
          },
        },
      ],
      {
        groupIdOverride: '456',
        groupNameOverride: 'Override Group',
        groupDescriptionOverride: 'Override description',
      },
    )

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')
        expect(snapshot.phase).toBe('success')
        expect(snapshot.outputDir).toBe(path.join(tempDir, '456'))

        const sitePath = path.join(tempDir, '456', 'site.json')
        const indexPath = path.join(tempDir, '456', 'index.html')
        const siteJson = JSON.parse(await fs.readFile(sitePath, 'utf8'))
        const indexHtml = await fs.readFile(indexPath, 'utf8')

        expect(siteJson.groupId).toBe('456')
        expect(siteJson.groupName).toBe('Override Group')
        expect(siteJson.groupDescription).toBe('Override description')
        expect(indexHtml).toContain('Override Group')
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('job did not finish in time')
  })

  it('writes markdown and html outputs to independently configured directories', async () => {
    const markdownRoot = path.join(tempDir, 'markdown-root')
    const htmlRoot = path.join(tempDir, 'html-root')
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '456',
        groupName: 'Split Group',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
      {
        resolveOutputTargets: async () => ({
          markdownOutputDir: markdownRoot,
          htmlOutputDir: htmlRoot,
        }),
      },
    )

    const jobId = await runner.start([
      {
        topicId: 'topic-1',
        prefetchedTopic: {
          topic_id: 'topic-1',
          title: 'Split output topic',
          create_time: '2026-03-31T10:00:00.000Z',
          talk: {
            text: 'Split output body',
            owner: { name: 'Split Author' },
          },
        },
      },
    ])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')
        expect(snapshot.outputDir).toBe(path.join(htmlRoot, '456'))

        const markdownGroupDir = path.join(markdownRoot, '456')
        const htmlGroupDir = path.join(htmlRoot, '456')

        await expect(fs.access(path.join(markdownGroupDir, '20260331_Split output topic.md'))).resolves.toBeUndefined()
        await expect(fs.access(path.join(markdownGroupDir, 'index.md'))).resolves.toBeUndefined()
        await expect(fs.access(path.join(htmlGroupDir, 'index.html'))).resolves.toBeUndefined()
        await expect(fs.access(path.join(htmlGroupDir, 'site.json'))).resolves.toBeUndefined()
        await expect(fs.access(path.join(htmlGroupDir, 'posts', '20260331_topic-1.html'))).resolves.toBeUndefined()
        await expect(fs.access(path.join(htmlRoot, 'index.html'))).resolves.toBeUndefined()
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('job did not finish in time')
  })

  it('downloads topic file attachments and links them from markdown and html outputs', async () => {
    const markdownRoot = path.join(tempDir, 'markdown-root')
    const htmlRoot = path.join(tempDir, 'html-root')
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '456',
        groupName: 'Attachment Group',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
      {
        resolveOutputTargets: async () => ({
          markdownOutputDir: markdownRoot,
          htmlOutputDir: htmlRoot,
        }),
        fetchFileDownloadUrl: async (fileId) => {
          expect(fileId).toBe('file-1')
          return 'https://files.zsxq.com/demo.pdf?token=redacted'
        },
        fetchBinary: async (downloadUrl) => {
          expect(downloadUrl).toBe('https://files.zsxq.com/demo.pdf?token=redacted')
          return new Uint8Array([1, 2, 3])
        },
      },
    )

    const jobId = await runner.start([
      {
        topicId: 'topic-attachment',
        prefetchedTopic: {
          topic_id: 'topic-attachment',
          title: 'Attachment topic',
          create_time: '2026-03-31T10:00:00.000Z',
          talk: {
            text: 'Attachment body',
            owner: { name: 'Attachment Author' },
            files: [
              {
                file_id: 'file-1',
                name: 'Guide.pdf',
              },
            ],
          },
        },
      },
    ])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')

        const markdownFile = path.join(markdownRoot, '456', '20260331_Attachment topic.md')
        const htmlFile = path.join(htmlRoot, '456', 'posts', '20260331_topic-attachment.html')
        const markdownAttachment = path.join(markdownRoot, '456', 'attachments', 'topic-attachment', 'Guide.pdf')
        const htmlAttachment = path.join(htmlRoot, '456', 'attachments', 'topic-attachment', 'Guide.pdf')
        const markdown = await fs.readFile(markdownFile, 'utf8')
        const html = await fs.readFile(htmlFile, 'utf8')

        await expect(fs.readFile(markdownAttachment)).resolves.toEqual(Buffer.from([1, 2, 3]))
        await expect(fs.readFile(htmlAttachment)).resolves.toEqual(Buffer.from([1, 2, 3]))
        expect(markdown).toContain('[Guide.pdf](./attachments/topic-attachment/Guide.pdf)')
        expect(html).toContain('href="../attachments/topic-attachment/Guide.pdf"')
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('job did not finish in time')
  })

  it('returns a job id before deferred topic loading finishes', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '456',
        groupName: 'Deferred Group',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    let releaseTopics: ((topics: ImportedTopic[]) => void) | undefined

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
    )

    const jobId = await runner.startDeferred(
      () =>
        new Promise<ImportedTopic[]>((resolve) => {
          releaseTopics = resolve
        }),
    )

    const initialSnapshot = runner.get(jobId)
    expect(initialSnapshot).toBeDefined()
    expect(initialSnapshot?.status).toBe('running')
    expect(initialSnapshot?.phase).toBe('checking-local')
    expect(initialSnapshot?.total).toBe(0)
    expect(initialSnapshot?.completed).toBe(0)
    expect(releaseTopics).toBeDefined()

    releaseTopics!([
      {
        topicId: 'topic-1',
        prefetchedTopic: {
          topic_id: 'topic-1',
          title: 'Deferred topic',
          create_time: '2026-03-31T10:00:00.000Z',
          talk: {
            text: 'Deferred body',
            owner: { name: 'Deferred Author' },
          },
        },
      },
    ])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')
        expect(snapshot.phase).toBe('success')
        expect(snapshot.total).toBe(1)
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('deferred job did not finish in time')
  })

  it('exposes deferred topic discovery progress before downloading starts', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '456',
        groupName: 'Discovery Progress Group',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    let releaseTopics: ((topics: ImportedTopic[]) => void) | undefined
    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
    )

    const jobId = await runner.startDeferred(
      ({ setDiscoveryProgress }) =>
        new Promise<ImportedTopic[]>((resolve) => {
          setDiscoveryProgress({ pages: 25, topics: 476 })
          releaseTopics = resolve
        }),
    )

    const loadingSnapshot = runner.get(jobId)
    expect(loadingSnapshot?.phase).toBe('checking-local')
    expect(loadingSnapshot?.discoveredPages).toBe(25)
    expect(loadingSnapshot?.discoveredTopics).toBe(476)
    expect(loadingSnapshot?.total).toBe(0)

    releaseTopics!([])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('deferred job did not finish in time')
  })

  it('can cancel a deferred job before topic loading completes', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '456',
        groupName: 'Cancelled Group',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    let releaseTopics: ((topics: ImportedTopic[]) => void) | undefined

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
    )

    const jobId = await runner.startDeferred(
      ({ throwIfCancelled }) =>
        new Promise<ImportedTopic[]>((resolve, reject) => {
          releaseTopics = (topics) => {
            try {
              throwIfCancelled()
              resolve(topics)
            } catch (error) {
              reject(error)
            }
          }
        }),
    )

    const snapshotAfterCancel = runner.cancel(jobId)
    expect(snapshotAfterCancel?.phase).toBe('cancelled')

    releaseTopics?.([
      {
        topicId: 'cancelled-topic',
        prefetchedTopic: {
          topic_id: 'cancelled-topic',
          title: 'Cancelled topic',
          create_time: '2026-03-31T10:00:00.000Z',
          talk: {
            text: 'Cancelled body',
            owner: { name: 'Cancelled Author' },
          },
        },
      },
    ])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('cancelled')
        expect(snapshot.phase).toBe('cancelled')
        expect(snapshot.error).toBe('任务已停止')
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('cancelled job did not finish in time')
  })

  it('keeps only a recent window of job results while preserving full progress counts', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '456',
        groupName: 'Windowed Group',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
    )

    const topics: ImportedTopic[] = Array.from({ length: 80 }, (_, index) => ({
      topicId: `topic-${index + 1}`,
      prefetchedTopic: {
        topic_id: `topic-${index + 1}`,
        title: `Windowed topic ${index + 1}`,
        create_time: '2026-03-31T10:00:00.000Z',
        talk: {
          text: `Windowed body ${index + 1}`,
          owner: { name: 'Windowed Author' },
        },
      },
    }))

    const jobId = await runner.start(topics)

    for (let attempt = 0; attempt < 200; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')
        expect(snapshot.total).toBe(80)
        expect(snapshot.completed).toBe(80)
        expect(snapshot.successful).toBe(80)
        expect(snapshot.results).toHaveLength(50)
        expect(snapshot.results[0]?.topicId).toBe('topic-31')
        expect(snapshot.results.at(-1)?.topicId).toBe('topic-80')
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('windowed job did not finish in time')
  })

  it('rejects unsafe group ids before writing output', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: 'group-unsafe',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async () => '',
    )

    await expect(
      runner.start([
        {
          topicId: 'topic-unsafe',
          prefetchedTopic: {
            topic_id: 'topic-unsafe',
            title: 'Unsafe topic',
            create_time: '2026-03-31T10:00:00.000Z',
            talk: {
              text: 'Unsafe body',
              owner: { name: 'Unsafe Author' },
            },
          },
        },
      ]),
    ).rejects.toThrow('Invalid groupId')
  })

  it('localizes manually referenced article links into standalone local article pages', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '48884222841448',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async (articleUrl) => {
        if (articleUrl === 'https://articles.zsxq.com/id_manual123.html') {
          return '## 被引用文章\n\n这是手动引用文章的正文。'
        }

        throw new Error(`unexpected article url: ${articleUrl}`)
      },
    )

    const jobId = await runner.start([
      {
        topicId: '4844528852881528',
        titleHint: '手动引用文章测试',
        createTimeHint: '2024-05-12T20:03:38.088+0800',
        prefetchedTopic: {
          topic_id: '4844528852881528',
          topic_uid: '4844528852881528',
          title: '手动引用文章测试',
          type: 'solution',
          create_time: '2024-05-12T20:03:38.088+0800',
          solution: {
            owner: { name: '无上' },
            text: '正文里引用了[Prompt 最佳实践](https://articles.zsxq.com/id_manual123.html)。',
          },
        },
      },
    ])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')
        const htmlPath = snapshot.results[0]?.htmlFilePath
        expect(htmlPath).toBeTruthy()
        const html = await fs.readFile(htmlPath!, 'utf8')
        const articlePath = path.join(
          tempDir,
          '48884222841448',
          'posts',
          'linked-articles',
          '4844528852881528_id_manual123.html',
        )
        const articleHtml = await fs.readFile(articlePath, 'utf8')

        expect(html).toContain('href="./linked-articles/4844528852881528_id_manual123.html"')
        expect(html).not.toContain('这是手动引用文章的正文。')
        expect(html).not.toContain('https://articles.zsxq.com/id_manual123.html')
        expect(articleHtml).toContain('被引用文章')
        expect(articleHtml).toContain('这是手动引用文章的正文。')
        expect(articleHtml).toContain('返回原帖')
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('job did not finish in time')
  })

  it('localizes talk article jumps into standalone local article pages instead of inlining them', async () => {
    const config: RuntimeConfig = {
      port: 8787,
      outputDir: tempDir,
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        groupId: '48884222841448',
        apiBaseUrl: 'https://api.zsxq.com/v2',
        requestDelayMs: 0,
        concurrency: 1,
      },
    }

    const runner = createJobRunner(
      config,
      async () => {
        throw new Error('should not fetch topic detail')
      },
      async (articleUrl) => {
        if (articleUrl === 'https://articles.zsxq.com/id_ai8zww0zjz8t.html') {
          return '## Memory Work：让 AI 记住你是谁\n\n这是原文正文。'
        }

        throw new Error(`unexpected article url: ${articleUrl}`)
      },
    )

    const jobId = await runner.start([
      {
        topicId: '45811514151842528',
        titleHint: '贾维斯和 her',
        createTimeHint: '2026-02-19T15:49:33.285+0800',
        prefetchedTopic: {
          topic_id: '45811514151842528',
          topic_uid: '45811514151842528',
          title: '贾维斯和 her',
          type: 'talk',
          create_time: '2026-02-19T15:49:33.285+0800',
          talk: {
            owner: { name: '小七姐' },
            text: '这是摘要。',
            article: {
              article_url: 'https://articles.zsxq.com/id_ai8zww0zjz8t.html',
              inline_article_url: 'https://articles.zsxq.com/inline_form/id_ai8zww0zjz8t.html',
            },
          },
        },
      },
    ])

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runner.get(jobId)
      if (snapshot && !['queued', 'running'].includes(snapshot.status)) {
        expect(snapshot.status).toBe('success')
        const htmlPath = snapshot.results[0]?.htmlFilePath
        expect(htmlPath).toBeTruthy()
        const html = await fs.readFile(htmlPath!, 'utf8')
        const articlePath = path.join(
          tempDir,
          '48884222841448',
          'posts',
          'linked-articles',
          '45811514151842528_id_ai8zww0zjz8t.html',
        )
        const articleHtml = await fs.readFile(articlePath, 'utf8')

        expect(html).toContain('href="./linked-articles/45811514151842528_id_ai8zww0zjz8t.html"')
        expect(html).not.toContain('这是原文正文。')
        expect(html).not.toContain('class="article-linked-block"')
        expect(articleHtml).toContain('这是原文正文。')
        return
      }

      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    throw new Error('job did not finish in time')
  })
})
