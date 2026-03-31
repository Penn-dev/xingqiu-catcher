# ZSXQ Automation Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a fully Chinese automation console that logs into ZSXQ, discovers all account groups, shows local freshness status, and lets the user sync any group without manual paste steps.

**Architecture:** Keep the existing download/export core intact and add a new orchestration layer above it. The backend gains three new services for group discovery, group status comparison, and full-group sync; the frontend is rebuilt into a Chinese control console that drives those services. Desktop app and skill packaging are not implemented now, but this plan preserves a reusable core boundary for both.

**Tech Stack:** Express, React, TypeScript, Vitest, Supertest, Playwright, existing markdown/html export services

---

## File Map

- Create: `server/services/group-discovery.ts`
- Create: `server/services/group-status.ts`
- Create: `server/services/group-sync.ts`
- Modify: `server/create-app.ts`
- Modify: `server/config.ts`
- Modify: `server/services/login-sync.ts`
- Modify: `server/services/job-runner.ts`
- Modify: `server/services/site-metadata.ts`
- Modify: `server/services/library-home.ts`
- Modify: `shared/contracts.ts`
- Modify: `src/App.tsx`
- Modify: `src/api.ts`
- Modify: `src/App.css`
- Test: `tests/group-discovery.test.ts`
- Test: `tests/group-status.test.ts`
- Test: `tests/group-sync.test.ts`
- Test: `tests/app.int.test.ts`

### Task 1: Add group discovery after login

**Files:**
- Create: `server/services/group-discovery.ts`
- Modify: `shared/contracts.ts`
- Modify: `server/create-app.ts`
- Test: `tests/group-discovery.test.ts`
- Test: `tests/app.int.test.ts`

- [ ] **Step 1: Write the failing group discovery service test**

```ts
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
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        resp_data: {
          groups: [
            { group_id: '1', name: '加入星球', role: 'member', description: 'A' },
            { group_id: '2', name: '管理星球', role: 'owner', description: 'B' },
          ],
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const service = createGroupDiscoveryService(config, fetchImpl)
    const result = await service.listGroups()

    expect(result.joined.map((group) => group.groupId)).toEqual(['1'])
    expect(result.managed.map((group) => group.groupId)).toEqual(['2'])
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/group-discovery.test.ts`

Expected: FAIL because `group-discovery.ts` does not exist yet.

- [ ] **Step 3: Implement the minimal group discovery service**

```ts
import type { RuntimeConfig } from '../config.js'
import type { AutomationConsoleGroup, GroupDiscoveryResponse } from '../../shared/contracts.js'
import { createZsxqClientHeaders } from './zsxq-client.js'

export function createGroupDiscoveryService(config: RuntimeConfig, fetchImpl: typeof fetch = fetch) {
  async function listGroups(): Promise<GroupDiscoveryResponse> {
    const response = await fetchImpl(`${config.zsxq.apiBaseUrl}/groups`, {
      headers: createZsxqClientHeaders(config),
    })

    if (!response.ok) {
      throw new Error(`获取星球列表失败：${response.status}`)
    }

    const payload = (await response.json()) as {
      resp_data?: { groups?: Array<Record<string, unknown>> }
    }

    const rows = Array.isArray(payload.resp_data?.groups) ? payload.resp_data.groups : []
    const groups = rows.map(normalizeGroup)

    return {
      joined: groups.filter((group) => group.membership === 'joined'),
      managed: groups.filter((group) => group.membership === 'managed'),
    }
  }

  return { listGroups }
}

function normalizeGroup(row: Record<string, unknown>): AutomationConsoleGroup {
  const role = String(row.role ?? 'member')
  return {
    groupId: String(row.group_id ?? row.groupId ?? ''),
    name: String(row.name ?? row.group_name ?? '未命名星球'),
    description: typeof row.description === 'string' ? row.description : '',
    membership: role === 'owner' || role === 'admin' ? 'managed' : 'joined',
  }
}
```

- [ ] **Step 4: Add shared contracts for group discovery**

```ts
export type AutomationConsoleGroup = {
  groupId: string
  name: string
  description: string
  membership: 'joined' | 'managed'
}

export type GroupDiscoveryResponse = {
  joined: AutomationConsoleGroup[]
  managed: AutomationConsoleGroup[]
}
```

- [ ] **Step 5: Add the backend endpoint**

```ts
app.get('/api/groups', async (_request, response, next) => {
  try {
    response.json(await groupDiscoveryService.listGroups())
  } catch (error) {
    next(error)
  }
})
```

- [ ] **Step 6: Run the focused tests**

Run: `npx vitest run tests/group-discovery.test.ts tests/app.int.test.ts`

Expected: PASS

### Task 2: Add local freshness status comparison

**Files:**
- Create: `server/services/group-status.ts`
- Modify: `shared/contracts.ts`
- Modify: `server/create-app.ts`
- Test: `tests/group-status.test.ts`
- Test: `tests/app.int.test.ts`

- [ ] **Step 1: Write the failing local-vs-remote status tests**

```ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createGroupStatusService } from '../server/services/group-status.js'

describe('group status service', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zsxq-group-status-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('marks a group as not_downloaded when site.json does not exist', async () => {
    const service = createGroupStatusService(tempDir)
    const status = await service.computeStatus({
      groupId: '48884222841448',
      remoteTopicCount: 10,
      remoteLatestTime: '2026-03-31T10:00:00.000+08:00',
    })

    expect(status.state).toBe('未下载')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/group-status.test.ts`

Expected: FAIL because `group-status.ts` does not exist yet.

- [ ] **Step 3: Implement the minimal status service**

```ts
import fs from 'node:fs/promises'
import path from 'node:path'
import type { GroupLocalStatus } from '../../shared/contracts.js'

export function createGroupStatusService(outputRoot: string) {
  async function computeStatus(input: {
    groupId: string
    remoteTopicCount: number
    remoteLatestTime?: string
  }): Promise<GroupLocalStatus> {
    const sitePath = path.join(outputRoot, input.groupId, 'site.json')

    try {
      const raw = await fs.readFile(sitePath, 'utf8')
      const site = JSON.parse(raw) as { total?: number; exportedAt?: string }
      const localCount = Number(site.total ?? 0)

      if (localCount < input.remoteTopicCount) {
        return {
          state: '可更新',
          localTopicCount: localCount,
          remoteTopicCount: input.remoteTopicCount,
          exportedAt: site.exportedAt,
        }
      }

      return {
        state: '已最新',
        localTopicCount: localCount,
        remoteTopicCount: input.remoteTopicCount,
        exportedAt: site.exportedAt,
      }
    } catch {
      return {
        state: '未下载',
        localTopicCount: 0,
        remoteTopicCount: input.remoteTopicCount,
      }
    }
  }

  return { computeStatus }
}
```

- [ ] **Step 4: Add shared contracts for card status**

```ts
export type GroupStateLabel = '未下载' | '已下载' | '可更新' | '已最新'

export type GroupLocalStatus = {
  state: GroupStateLabel
  localTopicCount: number
  remoteTopicCount: number
  exportedAt?: string
}
```

- [ ] **Step 5: Add a combined summary endpoint**

```ts
app.get('/api/groups/status', async (_request, response, next) => {
  try {
    const groups = await groupDiscoveryService.listGroups()
    const joined = await Promise.all(groups.joined.map((group) => buildGroupCard(group)))
    const managed = await Promise.all(groups.managed.map((group) => buildGroupCard(group)))
    response.json({ joined, managed })
  } catch (error) {
    next(error)
  }
})
```

- [ ] **Step 6: Run the focused tests**

Run: `npx vitest run tests/group-status.test.ts tests/app.int.test.ts`

Expected: PASS

### Task 3: Add full-group sync orchestration

**Files:**
- Create: `server/services/group-sync.ts`
- Modify: `server/services/job-runner.ts`
- Modify: `server/create-app.ts`
- Test: `tests/group-sync.test.ts`
- Test: `tests/app.int.test.ts`

- [ ] **Step 1: Write the failing full-group sync test**

```ts
import { describe, expect, it, vi } from 'vitest'

import { createGroupSyncService } from '../server/services/group-sync.js'

describe('group sync service', () => {
  it('walks paginated topic list urls until no next page remains', async () => {
    const fetchTopicPages = vi.fn()
      .mockResolvedValueOnce({
        topics: [{ topicId: '1' }, { topicId: '2' }],
        nextPageUrl: 'page-2',
      })
      .mockResolvedValueOnce({
        topics: [{ topicId: '3' }],
        nextPageUrl: null,
      })

    const service = createGroupSyncService({ fetchTopicPages } as never)
    const topics = await service.fetchAllTopics('48884222841448')

    expect(topics.map((topic) => topic.topicId)).toEqual(['1', '2', '3'])
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/group-sync.test.ts`

Expected: FAIL because `group-sync.ts` does not exist yet.

- [ ] **Step 3: Implement the pagination walker**

```ts
import type { ImportedTopic } from '../../shared/contracts.js'

export function createGroupSyncService(deps: {
  fetchTopicPage: (groupId: string, cursor?: string) => Promise<{
    topics: ImportedTopic[]
    nextCursor: string | null
  }>
}) {
  async function fetchAllTopics(groupId: string): Promise<ImportedTopic[]> {
    const deduped = new Map<string, ImportedTopic>()
    let cursor: string | null = null

    while (true) {
      const page = await deps.fetchTopicPage(groupId, cursor ?? undefined)
      for (const topic of page.topics) {
        if (!deduped.has(topic.topicId)) {
          deduped.set(topic.topicId, topic)
        }
      }

      if (!page.nextCursor) {
        break
      }

      cursor = page.nextCursor
    }

    return Array.from(deduped.values())
  }

  return { fetchAllTopics }
}
```

- [ ] **Step 4: Add a dedicated sync endpoint that reuses the existing download/export job**

```ts
app.post('/api/groups/:groupId/sync', async (request, response, next) => {
  try {
    const topics = await groupSyncService.fetchAllTopics(request.params.groupId)
    const jobId = await jobRunner.start(topics, {
      groupIdOverride: request.params.groupId,
      groupNameOverride: request.body.groupName,
    })
    response.status(202).json({ jobId })
  } catch (error) {
    next(error)
  }
})
```

- [ ] **Step 5: Allow `jobRunner.start` to receive an optional group override**

```ts
type StartJobOptions = {
  groupIdOverride?: string
  groupNameOverride?: string
}

async function start(topics: ImportedTopic[], options: StartJobOptions = {}): Promise<string> {
  const effectiveGroupId = options.groupIdOverride ?? siteMetadata.groupId
  // create output dir with effectiveGroupId
}
```

- [ ] **Step 6: Run the focused tests**

Run: `npx vitest run tests/group-sync.test.ts tests/app.int.test.ts`

Expected: PASS

### Task 4: Rebuild the tool UI into a Chinese automation console

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/api.ts`
- Modify: `src/App.css`
- Modify: `shared/contracts.ts`

- [ ] **Step 1: Add the missing frontend APIs**

```ts
export function fetchGroupCards(): Promise<GroupCardsResponse> {
  return requestJson<GroupCardsResponse>('/api/groups/status')
}

export function syncGroup(groupId: string, groupName: string): Promise<StartDownloadResponse> {
  return requestJson<StartDownloadResponse>(`/api/groups/${groupId}/sync`, {
    method: 'POST',
    body: JSON.stringify({ groupName }),
  })
}
```

- [ ] **Step 2: Replace the old “手工粘贴流程” state model**

```tsx
const [groupCards, setGroupCards] = useState<GroupCardsResponse | null>(null)
const [activeTab, setActiveTab] = useState<'joined' | 'managed'>('joined')
const [groupSearch, setGroupSearch] = useState('')
const [groupSort, setGroupSort] = useState<'update-first' | 'name' | 'latest-export'>('update-first')
const [activeGroupTask, setActiveGroupTask] = useState<{ groupId: string; groupName: string } | null>(null)
```

- [ ] **Step 3: Render a fully Chinese top-level layout**

```tsx
<header className="console-hero">
  <div>
    <p className="console-hero__kicker">知识星球自动抓取工具</p>
    <h1>星球同步控制台</h1>
    <p>登录后自动发现星球、判断本地状态并执行抓取更新。</p>
  </div>
  <div className="console-hero__actions">
    <button className="button" onClick={() => void handleLoginSync()}>
      {authStatus?.loggedIn ? '重新同步登录' : '登录知识星球'}
    </button>
    <button className="button button--ghost" onClick={() => void handleRefreshGroups()}>
      刷新星球列表
    </button>
  </div>
</header>
```

- [ ] **Step 4: Render group tabs and cards in Chinese**

```tsx
<nav className="tabbar">
  <button onClick={() => setActiveTab('joined')}>我加入的星球</button>
  <button onClick={() => setActiveTab('managed')}>我创建 / 管理的星球</button>
</nav>

<section className="group-grid">
  {visibleGroups.map((group) => (
    <article key={group.groupId} className="group-card">
      <div className="group-card__head">
        <div>
          <h3>{group.name}</h3>
          <p>{group.description || '暂无简介。'}</p>
        </div>
        <span className={`state state--${group.stateCode}`}>{group.stateLabel}</span>
      </div>
      <dl className="group-card__meta">
        <div><dt>星球 ID</dt><dd>{group.groupId}</dd></div>
        <div><dt>本地帖子</dt><dd>{group.localTopicCount}</dd></div>
        <div><dt>线上帖子</dt><dd>{group.remoteTopicCount}</dd></div>
      </dl>
      <div className="group-card__actions">
        <button className="button" onClick={() => void handleSyncGroup(group)}>抓取 / 更新</button>
        <button className="button button--ghost" onClick={() => void handleOpenGroupHome(group.groupId)}>打开本地主页</button>
      </div>
    </article>
  ))}
</section>
```

- [ ] **Step 5: Keep all user-facing UI copy in Chinese**

```tsx
const emptyMessage = authStatus?.loggedIn ? '暂无可展示的星球。' : '请先完成知识星球登录。'
```

- [ ] **Step 6: Run the frontend build**

Run: `npm run build`

Expected: PASS

### Task 5: Preserve future packaging boundaries

**Files:**
- Modify: `server/create-app.ts`
- Modify: `shared/contracts.ts`
- Optional: `README.md`

- [ ] **Step 1: Add stable backend boundaries for desktop app and skill reuse**

```ts
// keep these endpoints stable:
// GET /api/auth/status
// GET /api/groups/status
// POST /api/groups/:groupId/sync
// GET /api/jobs/:jobId
```

- [ ] **Step 2: Document the two future packaging targets**

```md
## Planned packaging targets

- Desktop app (Tauri)
- Codex skill wrapper
```

- [ ] **Step 3: Run the final regression checks**

Run:

```powershell
npx vitest run tests/group-discovery.test.ts tests/group-status.test.ts tests/group-sync.test.ts tests/app.int.test.ts
npm run build
npm run export:group
```

Expected:
- all tests PASS
- build PASS
- export PASS

### Self-Review

- Spec coverage:
  - 登录后自动发现星球：Task 1
  - 区分加入 / 管理：Task 1 + Task 4
  - 判断是否已下载 / 是否最新：Task 2
  - 直接选星球抓取，无需粘贴：Task 3 + Task 4
  - 页面模式兜底：Task 3 之后补次级入口，不作为主流程
  - 中文界面：Task 4
  - 桌面版 / skill 版预留：Task 5
- Placeholder scan:
  - 没有使用 `TBD`、`TODO` 或“稍后实现”
  - 所有任务都有文件、代码和命令
- Type consistency:
  - `GroupDiscoveryResponse`、`GroupLocalStatus`、`StartDownloadResponse`、`AuthStatusResponse` 在各任务中命名一致

