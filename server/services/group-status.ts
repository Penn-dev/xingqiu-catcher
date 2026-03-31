import fs from 'node:fs/promises'
import path from 'node:path'

import type {
  AutomationConsoleGroup,
  GroupDiscoveryResponse,
  GroupLocalState,
  GroupStatusCard,
  GroupStatusResponse,
  SearchIndexEntry,
} from '../../shared/contracts.js'

type LocalSnapshot = {
  total: number
  latestTime?: string
  exportedAt?: string
}

type ResolveHtmlOutputRoot = string | (() => Promise<string>)

export function createGroupStatusService(resolveHtmlOutputRoot: ResolveHtmlOutputRoot) {
  async function buildGroupStatusResponse(groups: GroupDiscoveryResponse): Promise<GroupStatusResponse> {
    const htmlOutputRoot = await getHtmlOutputRoot(resolveHtmlOutputRoot)
    return {
      joined: await Promise.all(groups.joined.map((group) => buildGroupStatusCard(group, htmlOutputRoot))),
      managed: await Promise.all(groups.managed.map((group) => buildGroupStatusCard(group, htmlOutputRoot))),
    }
  }

  async function buildGroupStatusCard(group: AutomationConsoleGroup, htmlOutputRoot: string): Promise<GroupStatusCard> {
    const localSnapshot = await readLocalSnapshot(htmlOutputRoot, group.groupId)
    if (!localSnapshot) {
      return {
        groupId: group.groupId,
        name: group.name,
        description: group.description,
        membership: group.membership,
        state: '未下载',
        localTopicCount: 0,
        remoteTopicCount: group.topicCount,
        remoteLatestTime: group.remoteLatestTime,
      }
    }

    return {
      groupId: group.groupId,
      name: group.name,
      description: group.description,
      membership: group.membership,
      state: resolveGroupState(localSnapshot, group.topicCount, group.remoteLatestTime),
      localTopicCount: localSnapshot.total,
      remoteTopicCount: group.topicCount,
      localLatestTime: localSnapshot.latestTime,
      remoteLatestTime: group.remoteLatestTime,
      exportedAt: localSnapshot.exportedAt,
      localHomePath: path.join(htmlOutputRoot, group.groupId, 'index.html'),
    }
  }

  return { buildGroupStatusResponse }
}

async function getHtmlOutputRoot(resolveHtmlOutputRoot: ResolveHtmlOutputRoot): Promise<string> {
  return typeof resolveHtmlOutputRoot === 'function' ? resolveHtmlOutputRoot() : resolveHtmlOutputRoot
}

async function readLocalSnapshot(outputDir: string, groupId: string): Promise<LocalSnapshot | null> {
  const groupDir = path.join(outputDir, groupId)
  const siteJsonPath = path.join(groupDir, 'site.json')
  const searchIndexPath = path.join(groupDir, 'search-index.json')
  const indexHtmlPath = path.join(groupDir, 'index.html')

  try {
    const [siteRaw, searchIndexRaw, indexHtml] = await Promise.all([
      fs.readFile(siteJsonPath, 'utf8'),
      fs.readFile(searchIndexPath, 'utf8'),
      fs.readFile(indexHtmlPath, 'utf8'),
    ])

    if (!indexHtml.trim()) {
      return null
    }

    const site = JSON.parse(siteRaw) as { total?: unknown; exportedAt?: unknown }
    const total = toOptionalNumber(site.total)
    if (typeof total !== 'number') {
      return null
    }

    const searchIndex = JSON.parse(searchIndexRaw)
    const latestTime = extractLatestPublishTime(searchIndex)
    if (searchIndexRaw.trim() !== '[]' && !latestTime) {
      return null
    }

    return {
      total,
      latestTime,
      exportedAt: typeof site.exportedAt === 'string' ? site.exportedAt : undefined,
    }
  } catch {
    return null
  }
}

function resolveGroupState(
  localSnapshot: LocalSnapshot,
  remoteTopicCount: number | undefined,
  remoteLatestTime: string | undefined,
): GroupLocalState {
  if (typeof remoteTopicCount === 'number' && localSnapshot.total < remoteTopicCount) {
    return '可更新'
  }

  if (remoteLatestTime && localSnapshot.latestTime && compareIsoTime(localSnapshot.latestTime, remoteLatestTime) < 0) {
    return '可更新'
  }

  if (remoteLatestTime && localSnapshot.latestTime && compareIsoTime(localSnapshot.latestTime, remoteLatestTime) === 0) {
    if (typeof remoteTopicCount !== 'number' || localSnapshot.total === remoteTopicCount) {
      return '已最新'
    }
  }

  if (typeof remoteTopicCount === 'number' && !remoteLatestTime && localSnapshot.total === remoteTopicCount) {
    return '已下载'
  }

  return '已下载'
}

function extractLatestPublishTime(searchIndex: unknown): string | undefined {
  const entries = Array.isArray(searchIndex) ? searchIndex : null
  if (!entries) {
    return undefined
  }

  let latestTime: string | undefined

  for (const entry of entries) {
    if (!isSearchIndexEntry(entry)) {
      return undefined
    }

    const publishTime = toOptionalIsoString(entry.publishTime)
    if (!publishTime) {
      return undefined
    }

    if (!latestTime || compareIsoTime(publishTime, latestTime) > 0) {
      latestTime = publishTime
    }
  }

  return latestTime
}

function isSearchIndexEntry(value: unknown): value is SearchIndexEntry {
  if (!value || typeof value !== 'object') {
    return false
  }

  const entry = value as Partial<SearchIndexEntry>
  return typeof entry.publishTime === 'string'
}

function compareIsoTime(left: string, right: string): number {
  return Date.parse(left) - Date.parse(right)
}

function toOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  return undefined
}

function toOptionalIsoString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString()
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 1e12 ? value * 1000 : value
    const parsed = new Date(milliseconds)
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
  }

  return undefined
}
