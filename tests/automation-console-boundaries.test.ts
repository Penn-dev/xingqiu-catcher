import request from 'supertest'
import { describe, expect, it } from 'vitest'

import { createApp } from '../server/create-app.js'
import type { RuntimeConfig } from '../server/config.js'
import { AUTOMATION_CONSOLE_API, PLANNED_PACKAGING_TARGETS } from '../shared/contracts.js'

describe('automation console boundaries', () => {
  const config: RuntimeConfig = {
    port: 8787,
    outputDir: 'C:/tmp/xingqiu-catcher-test-output',
    zsxq: {
      accessToken: 'token',
      sessionId: 'session',
      groupId: '42',
      apiBaseUrl: 'https://api.zsxq.com/v2',
      requestDelayMs: 0,
      concurrency: 1,
    },
  }

  it('exports the stable api routes for future packaging targets', () => {
    expect(AUTOMATION_CONSOLE_API.authStatus).toBe('/api/auth/status')
    expect(AUTOMATION_CONSOLE_API.groupsStatus).toBe('/api/groups/status')
    expect(AUTOMATION_CONSOLE_API.groupSync('42')).toBe('/api/groups/42/sync')
    expect(AUTOMATION_CONSOLE_API.job('job-123')).toBe('/api/jobs/job-123')
  })

  it('documents the future packaging targets', () => {
    expect(PLANNED_PACKAGING_TARGETS).toEqual(['桌面应用（Tauri）', 'Codex Skill 封装'])
  })

  it('keeps the stable automation routes available on the server', async () => {
    const app = createApp(config)

    const authResponse = await request(app).get(AUTOMATION_CONSOLE_API.authStatus)
    expect(authResponse.status).toBe(200)

    const groupsResponse = await request(app).get(AUTOMATION_CONSOLE_API.groupsStatus)
    expect([200, 401, 403, 429, 500]).toContain(groupsResponse.status)

    const syncResponse = await request(app)
      .post(AUTOMATION_CONSOLE_API.groupSync('42'))
      .send({ groupName: '测试星球' })
    expect([202, 401, 403, 429, 500]).toContain(syncResponse.status)

    const jobResponse = await request(app).get(AUTOMATION_CONSOLE_API.job('missing-job'))
    expect(jobResponse.status).toBe(404)
  })
})
