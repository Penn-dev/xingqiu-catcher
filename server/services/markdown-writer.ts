import path from 'node:path'

import type {
  DownloadResult,
  ImportedTopic,
  LocalizedArticleReference,
  TopicArticlePayload,
  TopicContentPayload,
  TopicFilePayload,
  TopicImagePayload,
} from '../../shared/contracts.js'

type TopicOwner = {
  name?: string
}

export type ZsxqTopic = {
  topic_id?: string
  topic_uid?: string
  title?: string
  type?: string
  create_time?: string
  talk?: {
    text?: string
    owner?: TopicOwner
    images?: TopicImagePayload[]
    files?: TopicFilePayload[]
    task_id?: string | number
    task_uid?: string | number
    article?: TopicArticlePayload
  }
  task?: TopicContentPayload
  question?: TopicContentPayload & {
    questionee?: TopicOwner
  }
  answer?: TopicContentPayload
  solution?: TopicContentPayload
  owner?: TopicOwner
}

export type BuiltDocument = {
  fileName: string
  relativePath: string
  markdown: string
  title: string
  author: string
  sourceUrl: string
  excerpt: string
  topicType: string
  bodyMarkdown: string
  htmlBodyMarkdown: string
  publishDate: string
  publishTime: string
  topicId: string
}

export type RenderablePost = BuiltDocument

const ARTICLE_LINK_REGEX = /\[([^\]]+)\]\((https:\/\/articles\.zsxq\.com\/id_[^)]+\.html)\)/g

export function buildMarkdownDocument(
  topic: ZsxqTopic,
  importedTopic?: ImportedTopic,
  groupId?: string,
): BuiltDocument {
  const topicId = getCanonicalTopicId(topic, importedTopic)
  const publishTime = stringifyValue(topic.create_time ?? importedTopic?.createTimeHint ?? new Date().toISOString())
  const publishDate = formatPublishDate(publishTime)
  const title = deriveTitle(topic, importedTopic)
  const body = deriveBody(topic, title, groupId)
  const author = stringifyValue(deriveAuthor(topic))
  const sourceUrl = stringifyValue(importedTopic?.url ?? `https://wx.zsxq.com/group/${groupId ?? 'unknown-group'}/topic/${topicId}`)
  const safeTitle = sanitizeFileSegment(normalizeTitleForFileName(title))
  const fileName = `${publishDate}_${safeTitle}.md`
  const relativePath = path.posix.join(groupId ?? 'unknown-group', fileName)
  const excerpt = deriveExcerpt(body)
  const topicType = stringifyValue(topic.type ?? 'talk')

  const frontMatter = [
    '---',
    `title: "${escapeYaml(title)}"`,
    `author: "${escapeYaml(author)}"`,
    `publishedAt: "${escapeYaml(publishTime)}"`,
    `topicId: "${escapeYaml(topicId)}"`,
    `sourceUrl: "${escapeYaml(sourceUrl)}"`,
    '---',
    '',
    `# ${title}`,
    '',
    `- Author: ${author}`,
    `- Published At: ${publishTime}`,
    `- Topic ID: ${topicId}`,
    `- Source URL: ${sourceUrl}`,
    '',
    '## Body',
    '',
    body || 'Body is empty.',
    '',
  ]

  return {
    fileName,
    relativePath,
    markdown: frontMatter.join('\n'),
    title,
    author,
    sourceUrl,
    excerpt,
    topicType,
    bodyMarkdown: body,
    htmlBodyMarkdown: body,
    publishDate,
    publishTime,
    topicId,
  }
}

export function buildIndexMarkdown(groupId: string, results: DownloadResult[]): string {
  const successRows = results.filter((result) => result.status === 'success')
  const lines = [
    `# ${groupId} Capture Index`,
    '',
    `- Total: ${results.length}`,
    `- Success: ${successRows.length}`,
    `- Failed: ${results.length - successRows.length}`,
    '',
    '## Saved Posts',
    '',
  ]

  for (const row of successRows) {
    const fileName = row.filePath ? path.basename(row.filePath) : `${row.topicId}.md`
    lines.push(`- [${row.title ?? row.topicId}](./${fileName})`)
  }

  const failedRows = results.filter((result) => result.status === 'failed')
  if (failedRows.length > 0) {
    lines.push('', '## Failed Posts', '')
    for (const row of failedRows) {
      lines.push(`- ${row.topicId}: ${row.reason ?? 'Unknown error'}`)
    }
  }

  lines.push('')
  return lines.join('\n')
}

export function localizeReferencedArticles(
  document: BuiltDocument,
  references: LocalizedArticleReference[],
): BuiltDocument {
  if (references.length === 0) {
    return document
  }

  let bodyMarkdown = document.bodyMarkdown
  let htmlBodyMarkdown = document.htmlBodyMarkdown

  for (const reference of references) {
    bodyMarkdown = bodyMarkdown.replaceAll(reference.url, reference.markdownPath)
    htmlBodyMarkdown = htmlBodyMarkdown.replaceAll(reference.url, reference.htmlPath)
  }

  bodyMarkdown = cleanupBodyMarkdown(bodyMarkdown)
  htmlBodyMarkdown = cleanupBodyMarkdown(htmlBodyMarkdown)
  return rebuildDocument(document, bodyMarkdown, htmlBodyMarkdown)
}

export function extractReferencedArticleUrls(markdown: string): string[] {
  const matches = markdown.matchAll(ARTICLE_LINK_REGEX)
  const urls = new Set<string>()
  for (const match of matches) {
    if (match[2]) {
      urls.add(match[2])
    }
  }
  return Array.from(urls)
}

export function sanitizeFileSegment(input: string): string {
  const cleaned = Array.from(input, (character) => {
    const codePoint = character.codePointAt(0) ?? 0
    if ('<>:"/\\|?*'.includes(character) || codePoint < 32) {
      return '_'
    }
    return character
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()

  return cleaned.slice(0, 70) || 'untitled'
}

function normalizeTitleForFileName(title: string): string {
  return title.replace(/(?:\.{3,}|…+)$/g, '').trim()
}

function deriveTitle(topic: ZsxqTopic, importedTopic?: ImportedTopic): string {
  const explicitTitle = stringifyValue(topic.title || importedTopic?.titleHint).trim()
  if (explicitTitle) {
    return explicitTitle.split(/\r?\n/)[0].trim()
  }

  const firstLine = derivePrimaryContent(topic)
    ?.text
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)

  if (firstLine) {
    return firstLine.slice(0, 60)
  }

  return `Post ${getCanonicalTopicId(topic, importedTopic)}`
}

function getCanonicalTopicId(topic: ZsxqTopic, importedTopic?: ImportedTopic): string {
  return topic.topic_uid ?? topic.topic_id ?? importedTopic?.topicId ?? 'unknown-topic'
}

function deriveBody(topic: ZsxqTopic, title: string, groupId?: string): string {
  if (topic.type === 'q&a') {
    return buildQaBody(topic)
  }

  const content = derivePrimaryContent(topic)
  const hasInlineArticle = Boolean(topic.talk?.article)
  const textBody = cleanupArticlePreviewText(
    stripRepeatedTitle(normalizeInlineContent(content?.text), title),
    hasInlineArticle,
  )
  const articleLink = buildArticleLink(topic.talk?.article)
  const imageMarkdown = buildImageMarkdown(content?.images)
  const fileMarkdown = buildFileMarkdown(content?.files)
  const relatedLinks = buildRelatedLinks(content, groupId)

  return cleanupBodyMarkdown([textBody, articleLink, imageMarkdown, fileMarkdown, relatedLinks].filter(Boolean).join('\n\n'))
}

function formatPublishDate(publishTime: string): string {
  const parsed = new Date(publishTime)
  if (Number.isNaN(parsed.getTime())) {
    return 'unknown-date'
  }

  const year = parsed.getFullYear()
  const month = `${parsed.getMonth() + 1}`.padStart(2, '0')
  const day = `${parsed.getDate()}`.padStart(2, '0')
  return `${year}${month}${day}`
}

function escapeYaml(value: unknown): string {
  return stringifyValue(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function rebuildDocument(document: BuiltDocument, bodyMarkdown: string, htmlBodyMarkdown = bodyMarkdown): BuiltDocument {
  const markdown = [
    '---',
    `title: "${escapeYaml(document.title)}"`,
    `author: "${escapeYaml(document.author)}"`,
    `publishedAt: "${escapeYaml(document.publishTime)}"`,
    `topicId: "${escapeYaml(document.topicId)}"`,
    `sourceUrl: "${escapeYaml(document.sourceUrl)}"`,
    '---',
    '',
    `# ${document.title}`,
    '',
    `- Author: ${document.author}`,
    `- Published At: ${document.publishTime}`,
    `- Topic ID: ${document.topicId}`,
    `- Source URL: ${document.sourceUrl}`,
    '',
    '## Body',
    '',
    bodyMarkdown || 'Body is empty.',
    '',
  ].join('\n')

  return {
    ...document,
    markdown,
    bodyMarkdown,
    htmlBodyMarkdown,
    excerpt: deriveExcerpt(bodyMarkdown),
  }
}

function stringifyValue(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (value == null) {
    return ''
  }
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function deriveExcerpt(body: string): string {
  const flattened = body
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/#{2,3}(?=\S)/g, ' ')
    .replace(/^- /gm, '')
    .replace(/\s+/g, ' ')
    .trim()

  return flattened.slice(0, 140)
}

function deriveAuthor(topic: ZsxqTopic): string {
  return (
    topic.solution?.owner?.name ??
    topic.task?.owner?.name ??
    topic.answer?.owner?.name ??
    topic.question?.owner?.name ??
    topic.talk?.owner?.name ??
    topic.owner?.name ??
    'Unknown'
  )
}

function derivePrimaryContent(topic: ZsxqTopic): TopicContentPayload | undefined {
  return topic.solution ?? topic.task ?? topic.talk
}

function stripRepeatedTitle(text: string, title: string): string {
  if (!text) {
    return ''
  }

  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() === title.trim()) {
    return lines.slice(1).join('\n').trim()
  }

  return text.trim()
}

function buildImageMarkdown(images?: TopicImagePayload[]): string {
  if (!images?.length) {
    return ''
  }

  return images
    .map((image, index) => {
      const url = image.original?.url ?? image.large?.url ?? image.thumbnail?.url
      if (!url) {
        return ''
      }
      return `![Image ${index + 1}](${url})`
    })
    .filter(Boolean)
    .join('\n\n')
}

function buildFileMarkdown(files?: TopicFilePayload[]): string {
  if (!files?.length) {
    return ''
  }

  const links = files
    .map((file) => {
      const name = stringifyValue(file.name ?? file.file_id ?? 'attachment').trim()
      const url = stringifyValue(file.url ?? file.download_url).trim()
      if (!name) {
        return ''
      }
      return url ? `- [${name}](${url})` : `- ${name}`
    })
    .filter(Boolean)

  return links.length > 0 ? ['## 附件', '', ...links].join('\n') : ''
}

function buildRelatedLinks(content?: TopicContentPayload, groupId?: string): string {
  const taskId = normalizeTopicReference(content?.task_id ?? content?.task_uid)
  if (!taskId) {
    return ''
  }

  return `[查看作业题目](https://wx.zsxq.com/group/${groupId ?? 'unknown-group'}/topic/${taskId})`
}

function buildArticleLink(article?: TopicArticlePayload): string {
  if (!article) {
    return ''
  }

  const articleUrl = article.article_url ?? article.inline_article_url
  return articleUrl ? `[查看原文](${articleUrl})` : ''
}

function buildQaBody(topic: ZsxqTopic): string {
  const questionText = normalizeInlineContent(topic.question?.text)
  const answerText = normalizeInlineContent(topic.answer?.text)
  const questionOwner = stringifyValue(topic.question?.owner?.name ?? 'Unknown')
  const questionee = stringifyValue(topic.question?.questionee?.name ?? topic.answer?.owner?.name ?? 'Unknown')

  return [
    `## Question\n\n- Asked By: ${questionOwner}\n- Asked To: ${questionee}\n\n${questionText || 'Question is empty.'}`,
    `## Answer\n\n- Answered By: ${stringifyValue(topic.answer?.owner?.name ?? 'Unknown')}\n\n${answerText || 'Answer is empty.'}`,
  ].join('\n\n').trim()
}

function normalizeTopicReference(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }

  if (typeof value === 'string' && value.trim()) {
    return value.trim()
  }

  return undefined
}

function normalizeInlineContent(text?: string): string {
  if (!text) {
    return ''
  }

  return text
    .replace(/&lt;br\s*\/?&gt;/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(
      /<e\b[^>]*type="web"[^>]*href="([^"]+)"[^>]*title="([^"]*)"[^>]*\/>/gi,
      (_match, href, title) => {
        const decodedHref = safeDecode(href)
        const decodedTitle = safeDecode(title) || decodedHref
        return `[${decodedTitle}](${decodedHref})`
      },
    )
    .replace(/<e\b[^>]*title="([^"]*)"[^>]*\/>/gi, (_match, title) => safeDecode(title))
    .replace(/<e\b[^>]*\/>/gi, '')
    .replace(/\u200b/g, '')
    .trim()
}

function cleanupArticlePreviewText(text: string, hasInlineArticle: boolean): string {
  if (!text) {
    return ''
  }

  if (!hasInlineArticle) {
    return text
  }

  return text
    .replace(/#{2,3}(?=\S)/g, '\n')
    .replace(/\*/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter((line, index, lines) => line || (index > 0 && lines[index - 1] !== ''))
    .join('\n')
    .trim()
}

function cleanupBodyMarkdown(body: string): string {
  if (!body) {
    return ''
  }

  const blocks = body
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)

  const cleaned: string[] = []
  for (const block of blocks) {
    if (block === '-') {
      continue
    }

    if (cleaned.at(-1) === block) {
      continue
    }

    cleaned.push(block)
  }

  return cleaned.join('\n\n').trim()
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
