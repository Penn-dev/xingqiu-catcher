import { describe, expect, it, vi } from 'vitest'

import { createGroupDiscoveryService } from '../server/services/group-discovery.js'
import type { RuntimeConfig } from '../server/config.js'

const config: RuntimeConfig = {
  port: 8787,
  outputDir: 'E:/tmp/output',
  runtimeCredentialsPath: 'E:/tmp/.local/credentials.json',
  zsxq: {
    accessToken: 'token',
    sessionId: 'session',
    groupId: undefined,
    groupName: undefined,
    groupDescription: undefined,
    apiBaseUrl: 'https://api.zsxq.com/v2',
    requestDelayMs: 0,
    concurrency: 1,
  },
}

describe('group discovery', () => {
  it('splits joined and managed groups from current account payload', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          resp_data: {
            groups: [
              { group_id: '1', name: 'Joined group', role: 'member', description: 'A' },
              { group_id: '2', name: 'Managed group', role: 'owner', description: 'B' },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const service = createGroupDiscoveryService(config, fetchImpl)
    const result = await service.listGroups()

    expect(result.joined.map((group) => group.groupId)).toEqual(['1'])
    expect(result.managed.map((group) => group.groupId)).toEqual(['2'])
  })

  it('retries auth variants until a successful response is returned', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            resp_data: {
              groups: [{ group_id: '3', name: 'Admin group', role: 'admin', description: 'C' }],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )

    const service = createGroupDiscoveryService(config, fetchImpl)
    const result = await service.listGroups()

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(result.managed.map((group) => group.groupId)).toEqual(['3'])
  })

  it('returns empty groups when payload shape is invalid', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          resp_data: {
            groups: 'bad-payload',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const service = createGroupDiscoveryService(config, fetchImpl)
    const result = await service.listGroups()

    expect(result).toEqual({ joined: [], managed: [] })
  })

  it('preserves readable text payloads for non-json upstream errors', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('gateway exploded', {
        status: 500,
        headers: { 'Content-Type': 'text/plain' },
      }),
    )

    const service = createGroupDiscoveryService(config, fetchImpl)

    await expect(service.listGroups()).rejects.toThrow('gateway exploded')
  })
})
