import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createGroupStatusService } from '../server/services/group-status.js'

describe('group status service', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xingqiu-group-status-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('marks a group as 未下载 when site.json is missing', async () => {
    const service = createGroupStatusService(() => Promise.resolve(tempDir))

    const response = await service.buildGroupStatusResponse({
      joined: [buildGroup('group-1', 'joined', 5, '2026-03-31T09:00:00.000Z')],
      managed: [],
    })

    expect(response.joined[0]).toMatchObject({
      state: '未下载',
      localTopicCount: 0,
      remoteTopicCount: 5,
    })
  })

  it('marks a group as 未下载 when index.html is missing', async () => {
    await writeLocalExport(tempDir, 'group-2', {
      total: 3,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndex: [{ publishTime: '2026-03-31T09:00:00.000Z' }],
      includeIndexHtml: false,
    })

    const service = createGroupStatusService(() => Promise.resolve(tempDir))
    const response = await service.buildGroupStatusResponse({
      joined: [buildGroup('group-2', 'joined', 3, '2026-03-31T09:00:00.000Z')],
      managed: [],
    })

    expect(response.joined[0]).toMatchObject({
      state: '未下载',
      localTopicCount: 0,
      remoteTopicCount: 3,
    })
  })

  it('marks a group as 未下载 when search-index.json cannot be parsed', async () => {
    await fs.mkdir(path.join(tempDir, 'group-3'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'group-3', 'site.json'),
      JSON.stringify({
        groupId: 'group-3',
        groupName: '测试星球',
        exportedAt: '2026-03-31T10:00:00.000Z',
        total: 2,
        successful: 2,
        failed: 0,
      }),
      'utf8',
    )
    await fs.writeFile(path.join(tempDir, 'group-3', 'search-index.json'), '{broken', 'utf8')
    await fs.writeFile(path.join(tempDir, 'group-3', 'index.html'), '<!doctype html>', 'utf8')

    const service = createGroupStatusService(() => Promise.resolve(tempDir))
    const response = await service.buildGroupStatusResponse({
      joined: [buildGroup('group-3', 'joined', 2, '2026-03-31T09:00:00.000Z')],
      managed: [],
    })

    expect(response.joined[0]).toMatchObject({
      state: '未下载',
      localTopicCount: 0,
      remoteTopicCount: 2,
    })
  })

  it('marks a group as 可更新 when the local latest topic is older than the remote latest topic', async () => {
    await writeLocalExport(tempDir, 'group-4', {
      total: 3,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndex: [
        { publishTime: '2026-03-30T08:00:00.000Z' },
        { publishTime: '2026-03-30T09:00:00.000Z' },
        { publishTime: '2026-03-30T10:00:00.000Z' },
      ],
    })

    const service = createGroupStatusService(() => Promise.resolve(tempDir))
    const response = await service.buildGroupStatusResponse({
      joined: [buildGroup('group-4', 'joined', 3, '2026-03-31T11:00:00.000Z')],
      managed: [],
    })

    expect(response.joined[0]).toMatchObject({
      state: '可更新',
      localTopicCount: 3,
      remoteTopicCount: 3,
      localLatestTime: '2026-03-30T10:00:00.000Z',
      remoteLatestTime: '2026-03-31T11:00:00.000Z',
    })
  })

  it('marks a group as 已下载 when the remote summary lacks latest time evidence', async () => {
    await writeLocalExport(tempDir, 'group-5', {
      total: 4,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndex: [
        { publishTime: '2026-03-31T07:00:00.000Z' },
        { publishTime: '2026-03-31T08:00:00.000Z' },
        { publishTime: '2026-03-31T09:00:00.000Z' },
        { publishTime: '2026-03-31T10:00:00.000Z' },
      ],
    })

    const service = createGroupStatusService(() => Promise.resolve(tempDir))
    const response = await service.buildGroupStatusResponse({
      joined: [buildGroup('group-5', 'joined', 4)],
      managed: [],
    })

    expect(response.joined[0]).toMatchObject({
      state: '已下载',
      localTopicCount: 4,
      localLatestTime: '2026-03-31T10:00:00.000Z',
      remoteLatestTime: undefined,
    })
    expect(response.joined[0].remoteTopicCount).toBe(4)
  })

  it('marks a group as 已最新 only when counts and latest times match', async () => {
    await writeLocalExport(tempDir, 'group-6', {
      total: 4,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndex: [
        { publishTime: '2026-03-31T07:00:00.000Z' },
        { publishTime: '2026-03-31T08:00:00.000Z' },
        { publishTime: '2026-03-31T09:00:00.000Z' },
        { publishTime: '2026-03-31T10:00:00.000Z' },
      ],
    })

    const service = createGroupStatusService(() => Promise.resolve(tempDir))
    const response = await service.buildGroupStatusResponse({
      joined: [],
      managed: [buildGroup('group-6', 'managed', 4, '2026-03-31T10:00:00.000Z')],
    })

    expect(response.managed[0]).toMatchObject({
      state: '已最新',
      localTopicCount: 4,
      remoteTopicCount: 4,
      localLatestTime: '2026-03-31T10:00:00.000Z',
      remoteLatestTime: '2026-03-31T10:00:00.000Z',
    })
  })

  it('marks a group as 已最新 when remote latest time exists without remote topic count but times match', async () => {
    await writeLocalExport(tempDir, 'group-7', {
      total: 2,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndex: [
        { publishTime: '2026-03-31T09:00:00.000Z' },
        { publishTime: '2026-03-31T10:00:00.000Z' },
      ],
    })

    const service = createGroupStatusService(() => Promise.resolve(tempDir))
    const response = await service.buildGroupStatusResponse({
      joined: [buildGroup('group-7', 'joined', undefined, '2026-03-31T10:00:00.000Z')],
      managed: [],
    })

    expect(response.joined[0]).toMatchObject({
      state: '已最新',
      localTopicCount: 2,
      localLatestTime: '2026-03-31T10:00:00.000Z',
      remoteLatestTime: '2026-03-31T10:00:00.000Z',
    })
    expect(response.joined[0].remoteTopicCount).toBeUndefined()
  })

  it('reads local status from the configured html output root instead of the legacy output root', async () => {
    const htmlRoot = path.join(tempDir, 'html-root')
    const legacyRoot = path.join(tempDir, 'legacy-root')
    await writeLocalExport(htmlRoot, 'group-8', {
      total: 1,
      exportedAt: '2026-03-31T10:00:00.000Z',
      searchIndex: [{ publishTime: '2026-03-31T10:00:00.000Z' }],
    })

    const service = createGroupStatusService(() => Promise.resolve(htmlRoot))
    const response = await service.buildGroupStatusResponse({
      joined: [buildGroup('group-8', 'joined', 1, '2026-03-31T10:00:00.000Z')],
      managed: [],
    })

    expect(response.joined[0].localHomePath).toBe(path.join(htmlRoot, 'group-8', 'index.html'))
    expect(response.joined[0].state).toBe('已最新')

    await fs.mkdir(path.join(legacyRoot, 'group-8'), { recursive: true })
    expect(response.joined[0].localHomePath).not.toBe(path.join(legacyRoot, 'group-8', 'index.html'))
  })
})

function buildGroup(groupId: string, membership: 'joined' | 'managed', topicCount?: number, remoteLatestTime?: string) {
  return {
    groupId,
    name: '测试星球',
    description: 'desc',
    membership,
    topicCount,
    remoteLatestTime,
  }
}

async function writeLocalExport(
  outputDir: string,
  groupId: string,
  options: {
    total: number
    exportedAt: string
    searchIndex: Array<{ publishTime: string }>
    includeIndexHtml?: boolean
  },
) {
  const groupDir = path.join(outputDir, groupId)
  await fs.mkdir(groupDir, { recursive: true })
  await fs.writeFile(
    path.join(groupDir, 'site.json'),
    JSON.stringify({
      groupId,
      groupName: '测试星球',
      exportedAt: options.exportedAt,
      total: options.total,
      successful: options.total,
      failed: 0,
    }),
    'utf8',
  )
  await fs.writeFile(path.join(groupDir, 'search-index.json'), JSON.stringify(options.searchIndex), 'utf8')
  if (options.includeIndexHtml !== false) {
    await fs.writeFile(path.join(groupDir, 'index.html'), '<!doctype html>', 'utf8')
  }
}
