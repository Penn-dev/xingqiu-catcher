import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import pLimit from 'p-limit'

import type { RuntimeConfig } from '../config.js'
import type {
  DownloadResult,
  ImportedTopic,
  JobPhase,
  JobSnapshot,
  LocalizedArticleReference,
  TopicContentPayload,
  TopicFilePayload,
} from '../../shared/contracts.js'
import { assertAuthReady } from '../config.js'
import {
  buildIndexMarkdown,
  buildMarkdownDocument,
  extractReferencedArticleUrls,
  localizeReferencedArticles,
  type ZsxqTopic,
} from './markdown-writer.js'
import { buildIndexHtml, buildLocalizedArticleHtmlDocument, buildPostHtmlDocument, siteStyles } from './html-writer.js'
import { refreshLibraryHome } from './library-home.js'
import { buildSearchIndex } from './search-index.js'
import { buildGroupSiteExport, resolveGroupSiteMetadata, type GroupSiteMetadataOverrides } from './site-metadata.js'
import { createZsxqClient } from './zsxq-client.js'

type TopicFetcher = ReturnType<typeof createZsxqClient>['fetchTopicDetail']
type ArticleFetcher = ReturnType<typeof createZsxqClient>['fetchInlineArticleMarkdown']
type FileDownloadUrlFetcher = ReturnType<typeof createZsxqClient>['fetchFileDownloadUrl']
type BinaryFetcher = (url: string) => Promise<Uint8Array>
type OutputTargets = {
  markdownOutputDir: string
  htmlOutputDir: string
}
type TopicLoaderControls = {
  jobId: string
  setPhase: (phase: JobPhase) => void
  setDiscoveryProgress: (progress: { pages: number; topics: number }) => void
  isCancelled: () => boolean
  throwIfCancelled: () => void
}
type TopicLoader = (controls: TopicLoaderControls) => Promise<ImportedTopic[]>
type CreateJobRunnerOptions = {
  resolveOutputTargets?: () => Promise<OutputTargets>
  fetchFileDownloadUrl?: FileDownloadUrlFetcher
  fetchBinary?: BinaryFetcher
}

const MAX_RECENT_JOB_RESULTS = 50

class CancelledJobError extends Error {
  constructor() {
    super('任务已停止')
    this.name = 'CancelledJobError'
  }
}

export function createJobRunner(
  config: RuntimeConfig,
  fetchTopicDetail: TopicFetcher = createZsxqClient(config).fetchTopicDetail,
  fetchInlineArticleMarkdown: ArticleFetcher = createZsxqClient(config).fetchInlineArticleMarkdown,
  options: CreateJobRunnerOptions = {},
) {
  const fetchFileDownloadUrl = options.fetchFileDownloadUrl ?? createZsxqClient(config).fetchFileDownloadUrl
  const fetchBinary = options.fetchBinary ?? fetchBinaryFromUrl
  const jobs = new Map<string, JobSnapshot>()
  const cancelledJobs = new Set<string>()
  type JobStartOptions = GroupSiteMetadataOverrides

  async function start(topics: ImportedTopic[], startOptions: JobStartOptions = {}): Promise<string> {
    const { jobId, siteMetadata, targets } = await createQueuedSnapshot(startOptions)
    const snapshot = jobs.get(jobId)
    if (snapshot) {
      snapshot.total = topics.length
    }
    void run(jobId, topics, siteMetadata, targets)
    return jobId
  }

  async function startDeferred(loadTopics: TopicLoader, startOptions: JobStartOptions = {}): Promise<string> {
    const { jobId, siteMetadata, targets } = await createQueuedSnapshot(startOptions)
    void runDeferred(jobId, loadTopics, siteMetadata, targets)
    return jobId
  }

  function get(jobId: string): JobSnapshot | undefined {
    return jobs.get(jobId)
  }

  function cancel(jobId: string): JobSnapshot | undefined {
    const snapshot = jobs.get(jobId)
    if (!snapshot || isFinishedStatus(snapshot.status)) {
      return snapshot
    }

    cancelledJobs.add(jobId)
    snapshot.status = 'cancelled'
    snapshot.phase = 'cancelled'
    snapshot.error = '任务已停止'
    snapshot.endedAt = new Date().toISOString()

    return snapshot
  }

  async function run(
    jobId: string,
    topics: ImportedTopic[],
    siteMetadata: ReturnType<typeof resolveGroupSiteMetadata>,
    targets: OutputTargets,
  ): Promise<void> {
    const snapshot = jobs.get(jobId)
    if (!snapshot || isFinishedStatus(snapshot.status)) {
      return
    }

    snapshot.status = 'running'
    setPhase(jobId, 'downloading')

    try {
      throwIfCancelled(jobId)

      if (topics.length === 0) {
        snapshot.status = 'success'
        snapshot.phase = 'success'
        snapshot.endedAt = new Date().toISOString()
        return
      }

      await fs.mkdir(snapshot.outputDir, { recursive: true })
      const needsRemoteFetch = topics.some((topic) => !topic.prefetchedTopic)
      if (needsRemoteFetch) {
        assertAuthReady(config)
      }

      const limit = pLimit(config.zsxq.concurrency)
      const orderedResults = topics.map((topic) =>
        limit(async () => {
          throwIfCancelled(jobId)
          const result = await processTopic(jobId, topic, siteMetadata, targets)
          appendRecentResult(snapshot, result)
          snapshot.completed += 1
          if (result.status === 'success') {
            snapshot.successful += 1
          } else {
            snapshot.failed += 1
          }
          return result
        }),
      )

      const resolved = await Promise.all(orderedResults)
      throwIfCancelled(jobId)

      setPhase(jobId, 'writing-output')
      await writeIndexes(resolved, siteMetadata, targets)
      throwIfCancelled(jobId)

      snapshot.status = snapshot.failed > 0 ? 'failed' : 'success'
      snapshot.phase = snapshot.status === 'success' ? 'success' : 'failed'
      snapshot.endedAt = new Date().toISOString()
    } catch (error) {
      finalizeJobFailure(jobId, topics, error)
    }
  }

  async function runDeferred(
    jobId: string,
    loadTopics: TopicLoader,
    siteMetadata: ReturnType<typeof resolveGroupSiteMetadata>,
    targets: OutputTargets,
  ): Promise<void> {
    const snapshot = jobs.get(jobId)
    if (!snapshot || isFinishedStatus(snapshot.status)) {
      return
    }

    snapshot.status = 'running'
    setPhase(jobId, 'checking-local')

    const controls: TopicLoaderControls = {
      jobId,
      setPhase: (phase) => setPhase(jobId, phase),
      setDiscoveryProgress: (progress) => setDiscoveryProgress(jobId, progress),
      isCancelled: () => isCancelled(jobId),
      throwIfCancelled: () => throwIfCancelled(jobId),
    }

    try {
      const topics = await loadTopics(controls)
      snapshot.total = topics.length
      throwIfCancelled(jobId)
      await run(jobId, topics, siteMetadata, targets)
    } catch (error) {
      finalizeJobFailure(jobId, [], error)
    }
  }

  async function processTopic(
    jobId: string,
    topic: ImportedTopic,
    siteMetadata: ReturnType<typeof resolveGroupSiteMetadata>,
    targets: OutputTargets,
  ): Promise<DownloadResult> {
    try {
      throwIfCancelled(jobId)
      const topicRecord = topic.prefetchedTopic
        ? normalizePrefetchedTopic(topic.prefetchedTopic, topic.topicId)
        : await fetchTopicDetail(topic)
      throwIfCancelled(jobId)

      const articleSourceUrl = topicRecord.talk?.article?.article_url ?? topicRecord.talk?.article?.inline_article_url
      if (articleSourceUrl && topicRecord.talk?.article && !topicRecord.talk.article.markdown) {
        topicRecord.talk.article.markdown = await fetchInlineArticleMarkdown(articleSourceUrl)
      }
      throwIfCancelled(jobId)

      await localizeTopicFiles(topicRecord, resolveTopicId(topicRecord, topic.topicId), siteMetadata.groupId, targets)
      throwIfCancelled(jobId)

      let document = buildMarkdownDocument(topicRecord, topic, siteMetadata.groupId)
      const referencedArticles = await fetchReferencedArticles(document.bodyMarkdown, document.topicId, siteMetadata.groupId)
      if (referencedArticles.length > 0) {
        document = localizeReferencedArticles(document, referencedArticles)
      }
      throwIfCancelled(jobId)

      const absolutePath = path.join(targets.markdownOutputDir, document.relativePath)
      const htmlDocument = buildPostHtmlDocument(
        {
          ...document,
          excerpt: '',
          htmlBodyMarkdown: document.htmlBodyMarkdown.replaceAll('](./attachments/', '](../attachments/'),
        },
        siteMetadata,
      )
      const absoluteHtmlPath = path.join(targets.htmlOutputDir, htmlDocument.relativePath)
      const linkedArticleDocuments = referencedArticles.map((reference) =>
        buildLocalizedArticleHtmlDocument(
          {
            fileName: path.posix.basename(reference.relativePath),
            relativePath: reference.relativePath,
            title: reference.title,
            markdown: reference.markdown,
            sourceUrl: reference.url,
            parentTitle: document.title,
            parentHref: `../${htmlDocument.fileName}`,
          },
          siteMetadata,
        ),
      )

      await fs.mkdir(path.dirname(absoluteHtmlPath), { recursive: true })
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      await Promise.all([
        fs.writeFile(absolutePath, document.markdown, 'utf8'),
        fs.writeFile(absoluteHtmlPath, htmlDocument.html, 'utf8'),
        ...linkedArticleDocuments.map(async (articleDocument) => {
          const articleAbsolutePath = path.join(targets.htmlOutputDir, articleDocument.relativePath)
          await fs.mkdir(path.dirname(articleAbsolutePath), { recursive: true })
          await fs.writeFile(articleAbsolutePath, articleDocument.html, 'utf8')
        }),
      ])
      throwIfCancelled(jobId)

      return {
        topicId: document.topicId,
        status: 'success',
        title: document.title,
        author: document.author,
        excerpt: document.excerpt,
        publishTime: topicRecord.create_time ?? topic.createTimeHint,
        topicType: document.topicType,
        url: document.sourceUrl,
        filePath: absolutePath,
        htmlFilePath: absoluteHtmlPath,
      }
    } catch (error) {
      if (error instanceof CancelledJobError) {
        throw error
      }

      return {
        topicId: topic.topicId,
        status: 'failed',
        url: topic.url,
        reason: error instanceof Error ? error.message : 'Unknown download failure.',
      }
    }
  }

  async function fetchReferencedArticles(
    markdown: string,
    topicId: string,
    groupId: string,
  ): Promise<LocalizedArticleReference[]> {
    const urls = extractReferencedArticleUrls(markdown)
    const localized: LocalizedArticleReference[] = []

    for (const url of urls) {
      const articleMarkdown = await fetchInlineArticleMarkdown(url)
      if (!articleMarkdown.trim()) {
        continue
      }

      const articleId = extractArticleId(url)
      localized.push({
        url,
        articleId,
        title: deriveArticleTitle(articleMarkdown, articleId),
        markdown: articleMarkdown,
        markdownPath: `./posts/linked-articles/${topicId}_${articleId}.html`,
        htmlPath: `./linked-articles/${topicId}_${articleId}.html`,
        relativePath: path.posix.join(groupId, 'posts', 'linked-articles', `${topicId}_${articleId}.html`),
      })
    }

    return localized
  }

  async function localizeTopicFiles(
    topicRecord: ZsxqTopic,
    topicId: string,
    groupId: string,
    targets: OutputTargets,
  ): Promise<void> {
    const files = getTopicFiles(topicRecord)
    if (files.length === 0) {
      return
    }

    const seen = new Set<string>()
    for (const file of files) {
      const fileId = file.file_id
      const name = typeof file.name === 'string' && file.name.trim() ? file.name.trim() : String(fileId ?? 'attachment')
      const fileName = sanitizeFileSegment(name)
      const key = `${fileId ?? fileName}:${fileName}`
      if (seen.has(key)) {
        continue
      }
      seen.add(key)

      const remoteUrl = file.download_url ?? file.url ?? (fileId ? await fetchFileDownloadUrl(fileId) : undefined)
      if (!remoteUrl) {
        continue
      }

      const content = await fetchBinary(remoteUrl)
      const relativeHref = `./attachments/${topicId}/${fileName}`
      const relativeFilePath = path.join(groupId, 'attachments', topicId, fileName)
      const absoluteTargets = Array.from(
        new Set([
          path.join(targets.markdownOutputDir, relativeFilePath),
          path.join(targets.htmlOutputDir, relativeFilePath),
        ]),
      )

      await Promise.all(
        absoluteTargets.map(async (absoluteTarget) => {
          await fs.mkdir(path.dirname(absoluteTarget), { recursive: true })
          await fs.writeFile(absoluteTarget, content)
        }),
      )

      file.url = relativeHref
    }
  }

  async function writeIndexes(
    results: DownloadResult[],
    siteMetadata: ReturnType<typeof resolveGroupSiteMetadata>,
    targets: OutputTargets,
  ): Promise<void> {
    const markdownOutputDir = path.join(targets.markdownOutputDir, siteMetadata.groupId)
    const htmlOutputDir = path.join(targets.htmlOutputDir, siteMetadata.groupId)
    const indexMarkdown = buildIndexMarkdown(siteMetadata.groupName, results)
    const searchIndex = buildSearchIndex(results)
    const indexHtml = buildIndexHtml(siteMetadata, results, searchIndex)
    const siteExport = buildGroupSiteExport(siteMetadata, results)
    const assetsDir = path.join(htmlOutputDir, 'assets')
    await fs.mkdir(assetsDir, { recursive: true })
    await fs.mkdir(markdownOutputDir, { recursive: true })
    await Promise.all([
      fs.writeFile(path.join(markdownOutputDir, 'index.md'), indexMarkdown, 'utf8'),
      fs.writeFile(path.join(htmlOutputDir, 'index.json'), JSON.stringify(results, null, 2), 'utf8'),
      fs.writeFile(path.join(htmlOutputDir, 'search-index.json'), JSON.stringify(searchIndex, null, 2), 'utf8'),
      fs.writeFile(path.join(htmlOutputDir, 'site.json'), JSON.stringify(siteExport, null, 2), 'utf8'),
      fs.writeFile(path.join(htmlOutputDir, 'index.html'), indexHtml, 'utf8'),
      fs.writeFile(path.join(assetsDir, 'styles.css'), siteStyles, 'utf8'),
    ])
    await refreshLibraryHome(targets.htmlOutputDir)
  }

  function setPhase(jobId: string, phase: JobPhase) {
    const snapshot = jobs.get(jobId)
    if (!snapshot || isFinishedStatus(snapshot.status)) {
      return
    }

    snapshot.phase = phase
  }

  function setDiscoveryProgress(jobId: string, progress: { pages: number; topics: number }) {
    const snapshot = jobs.get(jobId)
    if (!snapshot || isFinishedStatus(snapshot.status)) {
      return
    }

    snapshot.discoveredPages = Math.max(0, Math.trunc(progress.pages))
    snapshot.discoveredTopics = Math.max(0, Math.trunc(progress.topics))
  }

  function isCancelled(jobId: string) {
    return cancelledJobs.has(jobId)
  }

  function throwIfCancelled(jobId: string) {
    const snapshot = jobs.get(jobId)
    if (!snapshot) {
      throw new CancelledJobError()
    }

    if (snapshot.status === 'cancelled' || cancelledJobs.has(jobId)) {
      throw new CancelledJobError()
    }
  }

  function finalizeJobFailure(jobId: string, topics: ImportedTopic[], error: unknown) {
    const snapshot = jobs.get(jobId)
    if (!snapshot || isFinishedStatus(snapshot.status)) {
      return
    }

    if (error instanceof CancelledJobError) {
      snapshot.status = 'cancelled'
      snapshot.phase = 'cancelled'
      snapshot.error = '任务已停止'
      snapshot.endedAt = new Date().toISOString()
      return
    }

    snapshot.status = 'failed'
    snapshot.phase = 'failed'
    snapshot.error =
      error instanceof Error
        ? `Probe failed for topic ${topics[0]?.topicId ?? 'unknown'}: ${error.message}`
        : 'Unknown job failure.'
    snapshot.endedAt = new Date().toISOString()
  }

  return {
    start,
    startDeferred,
    get,
    cancel,
  }

  async function createQueuedSnapshot(startOptions: JobStartOptions) {
    const jobId = randomUUID()
    const siteMetadata = resolveGroupSiteMetadata(config, startOptions)
    const targets = await resolveOutputTargets()
    const outputDir = path.join(targets.htmlOutputDir, siteMetadata.groupId)
    const snapshot: JobSnapshot = {
      jobId,
      status: 'queued',
      phase: 'queued',
      total: 0,
      completed: 0,
      successful: 0,
      failed: 0,
      startedAt: new Date().toISOString(),
      outputDir,
      results: [],
    }

    jobs.set(jobId, snapshot)
    return { jobId, siteMetadata, targets }
  }

  async function resolveOutputTargets(): Promise<OutputTargets> {
    return (
      (await options.resolveOutputTargets?.()) ?? {
        markdownOutputDir: config.appSettings?.markdownOutputDir ?? config.outputDir,
        htmlOutputDir: config.appSettings?.htmlOutputDir ?? config.outputDir,
      }
    )
  }
}

function appendRecentResult(snapshot: JobSnapshot, result: DownloadResult) {
  snapshot.results.push(result)
  if (snapshot.results.length > MAX_RECENT_JOB_RESULTS) {
    snapshot.results.splice(0, snapshot.results.length - MAX_RECENT_JOB_RESULTS)
  }
}

async function fetchBinaryFromUrl(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`附件下载失败：HTTP ${response.status}`)
  }

  return new Uint8Array(await response.arrayBuffer())
}

function getTopicFiles(topic: ZsxqTopic): TopicFilePayload[] {
  const containers: Array<TopicContentPayload | undefined> = [
    topic.talk,
    topic.task,
    topic.question,
    topic.answer,
    topic.solution,
  ]

  return containers.flatMap((container) => container?.files ?? [])
}

function resolveTopicId(topic: ZsxqTopic, fallbackTopicId: string): string {
  return topic.topic_uid ?? topic.topic_id ?? fallbackTopicId
}

function sanitizeFileSegment(value: string): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()

  return cleaned || 'attachment'
}

function extractArticleId(url: string): string {
  const matched = url.match(/\/(id_[a-z0-9]+)\.html/i)
  return matched?.[1] ?? 'linked-article'
}

function deriveArticleTitle(markdown: string, fallbackId: string): string {
  const titleLine = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^#{1,3}\s+/.test(line))

  if (titleLine) {
    return titleLine.replace(/^#{1,3}\s+/, '').trim()
  }

  return fallbackId
}

function normalizePrefetchedTopic(topic: ImportedTopic['prefetchedTopic'], fallbackTopicId: string): ZsxqTopic {
  return {
    topic_id: typeof topic?.topic_id === 'number' ? String(topic.topic_id) : topic?.topic_id ?? fallbackTopicId,
    topic_uid: typeof topic?.topic_uid === 'number' ? String(topic.topic_uid) : topic?.topic_uid,
    title: topic?.title,
    type: topic?.type,
    create_time: typeof topic?.create_time === 'number' ? String(topic.create_time) : topic?.create_time,
    talk: topic?.talk,
    task: topic?.task,
    question: topic?.question,
    answer: topic?.answer,
    solution: topic?.solution,
    owner: topic?.owner,
  }
}

function isFinishedStatus(status: JobSnapshot['status']) {
  return ['success', 'failed', 'cancelled'].includes(status)
}
