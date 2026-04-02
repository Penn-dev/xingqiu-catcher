import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import pLimit from 'p-limit'

import type { RuntimeConfig } from '../config.js'
import type { DownloadResult, ImportedTopic, JobSnapshot, LocalizedArticleReference } from '../../shared/contracts.js'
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
type OutputTargets = {
  markdownOutputDir: string
  htmlOutputDir: string
}
type TopicLoader = () => Promise<ImportedTopic[]>
type CreateJobRunnerOptions = {
  resolveOutputTargets?: () => Promise<OutputTargets>
}

const MAX_RECENT_JOB_RESULTS = 50

export function createJobRunner(
  config: RuntimeConfig,
  fetchTopicDetail: TopicFetcher = createZsxqClient(config).fetchTopicDetail,
  fetchInlineArticleMarkdown: ArticleFetcher = createZsxqClient(config).fetchInlineArticleMarkdown,
  options: CreateJobRunnerOptions = {},
) {
  const jobs = new Map<string, JobSnapshot>()
  type JobStartOptions = GroupSiteMetadataOverrides

  async function start(topics: ImportedTopic[], options: JobStartOptions = {}): Promise<string> {
    const { jobId, siteMetadata, targets } = await createQueuedSnapshot(options)
    const snapshot = jobs.get(jobId)
    if (snapshot) {
      snapshot.total = topics.length
    }
    void run(jobId, topics, siteMetadata, targets)
    return jobId
  }

  async function startDeferred(loadTopics: TopicLoader, options: JobStartOptions = {}): Promise<string> {
    const { jobId, siteMetadata, targets } = await createQueuedSnapshot(options)
    void runDeferred(jobId, loadTopics, siteMetadata, targets)
    return jobId
  }

  function get(jobId: string): JobSnapshot | undefined {
    return jobs.get(jobId)
  }

  async function run(
    jobId: string,
    topics: ImportedTopic[],
    siteMetadata: ReturnType<typeof resolveGroupSiteMetadata>,
    targets: OutputTargets,
  ): Promise<void> {
    const snapshot = jobs.get(jobId)
    if (!snapshot) {
      return
    }

    snapshot.status = 'running'

    try {
      if (topics.length === 0) {
        throw new Error('No topics to download.')
      }

      await fs.mkdir(snapshot.outputDir, { recursive: true })
      const needsRemoteFetch = topics.some((topic) => !topic.prefetchedTopic)
      if (needsRemoteFetch) {
        assertAuthReady(config)
      }

      const limit = pLimit(config.zsxq.concurrency)
      const orderedResults = topics.map((topic) =>
        limit(async () => {
          const result = await processTopic(topic, siteMetadata, targets)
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

      await writeIndexes(resolved, siteMetadata, targets)

      snapshot.status = snapshot.failed > 0 ? 'failed' : 'success'
      snapshot.endedAt = new Date().toISOString()
    } catch (error) {
      snapshot.status = 'failed'
      snapshot.error = error instanceof Error ? `Probe failed for topic ${topics[0]?.topicId ?? 'unknown'}: ${error.message}` : 'Unknown job failure.'
      snapshot.endedAt = new Date().toISOString()
    }
  }

  async function runDeferred(
    jobId: string,
    loadTopics: TopicLoader,
    siteMetadata: ReturnType<typeof resolveGroupSiteMetadata>,
    targets: OutputTargets,
  ): Promise<void> {
    const snapshot = jobs.get(jobId)
    if (!snapshot) {
      return
    }

    try {
      const topics = await loadTopics()
      snapshot.total = topics.length
      await run(jobId, topics, siteMetadata, targets)
    } catch (error) {
      snapshot.status = 'failed'
      snapshot.error = error instanceof Error ? error.message : 'Unknown job failure.'
      snapshot.endedAt = new Date().toISOString()
    }
  }

  async function processTopic(
    topic: ImportedTopic,
    siteMetadata: ReturnType<typeof resolveGroupSiteMetadata>,
    targets: OutputTargets,
  ): Promise<DownloadResult> {
    try {
      const topicRecord = topic.prefetchedTopic
        ? normalizePrefetchedTopic(topic.prefetchedTopic, topic.topicId)
        : await fetchTopicDetail(topic)
      const articleSourceUrl = topicRecord.talk?.article?.article_url ?? topicRecord.talk?.article?.inline_article_url
      if (articleSourceUrl && topicRecord.talk?.article && !topicRecord.talk.article.markdown) {
        topicRecord.talk.article.markdown = await fetchInlineArticleMarkdown(articleSourceUrl)
      }
      let document = buildMarkdownDocument(topicRecord, topic, siteMetadata.groupId)
      const referencedArticles = await fetchReferencedArticles(document.bodyMarkdown, document.topicId, siteMetadata.groupId)
      if (referencedArticles.length > 0) {
        document = localizeReferencedArticles(document, referencedArticles)
      }
      const absolutePath = path.join(targets.markdownOutputDir, document.relativePath)
      const htmlDocument = buildPostHtmlDocument({ ...document, excerpt: '' }, siteMetadata)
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

  return {
    start,
    startDeferred,
    get,
  }

  async function createQueuedSnapshot(options: JobStartOptions) {
    const jobId = randomUUID()
    const siteMetadata = resolveGroupSiteMetadata(config, options)
    const targets = await resolveOutputTargets()
    const outputDir = path.join(targets.htmlOutputDir, siteMetadata.groupId)
    const snapshot: JobSnapshot = {
      jobId,
      status: 'queued',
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
    topic_id:
      typeof topic?.topic_id === 'number'
        ? String(topic.topic_id)
        : topic?.topic_id ?? fallbackTopicId,
    topic_uid:
      typeof topic?.topic_uid === 'number'
        ? String(topic.topic_uid)
        : topic?.topic_uid,
    title: topic?.title,
    type: topic?.type,
    create_time:
      typeof topic?.create_time === 'number'
        ? String(topic.create_time)
        : topic?.create_time,
    talk: topic?.talk,
    task: topic?.task,
    question: topic?.question,
    answer: topic?.answer,
    solution: topic?.solution,
    owner: topic?.owner,
  }
}
