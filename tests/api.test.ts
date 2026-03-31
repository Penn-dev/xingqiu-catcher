import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

import { fetchAppSettings, fetchGroupCards, openFileTarget, saveAppSettings, syncGroup } from '../src/api.js'

describe('api client', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    global.fetch = originalFetch
  })

  it('loads group status from the console endpoint', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ joined: [], managed: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await fetchGroupCards()

    expect(fetchMock).toHaveBeenCalledWith('/api/groups/status', expect.any(Object))
  })

  it('loads application settings from the console endpoint', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          preserveLogin: true,
          maxConcurrentGroups: 2,
          autoRetryCount: 2,
          markdownOutputDir: 'E:/tmp/md',
          htmlOutputDir: 'E:/tmp/html',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )

    await fetchAppSettings()

    expect(fetchMock).toHaveBeenCalledWith('/api/app-settings', expect.any(Object))
  })

  it('saves application settings through the console endpoint', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          preserveLogin: false,
          maxConcurrentGroups: 3,
          autoRetryCount: 1,
          markdownOutputDir: 'E:/tmp/md',
          htmlOutputDir: 'E:/tmp/html',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )

    await saveAppSettings({
      preserveLogin: false,
      maxConcurrentGroups: 3,
      autoRetryCount: 1,
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/app-settings',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          preserveLogin: false,
          maxConcurrentGroups: 3,
          autoRetryCount: 1,
        }),
      }),
    )
  })

  it('starts sync for a specific group', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ jobId: 'job-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await syncGroup('group-123', {
      groupName: '测试星球',
      groupDescription: '测试简介',
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/groups/group-123/sync',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          groupName: '测试星球',
          groupDescription: '测试简介',
        }),
      }),
    )
  })

  it('opens a local file target through the server helper', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))

    await openFileTarget('C:/tmp/output/group/index.html')

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/open-file',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ path: 'C:/tmp/output/group/index.html', selectFile: true }),
      }),
    )
  })

  it('opens a local homepage directly when selecting files is disabled', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))

    await openFileTarget('C:/tmp/output/group/index.html', false)

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/open-file',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ path: 'C:/tmp/output/group/index.html', selectFile: false }),
      }),
    )
  })
})
