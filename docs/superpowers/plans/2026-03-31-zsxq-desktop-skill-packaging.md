# ZSXQ Desktop + Skill Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为现有自动化控制台补齐桌面版与 Skill 版所需的配置、边界与骨架，同时不破坏现有抓取与导出主链。

**Architecture:** 先在现有 Web 自动化控制台之上补一层“应用配置与封装边界”，把登录保留、并发抓取、自动重试、双导出目录这些能力沉淀成稳定服务与 API。然后再补桌面版入口元数据和 Skill 骨架，保持桌面版与 Skill 版都复用同一套抓取核心，而不是复制逻辑。

**Tech Stack:** Express, React, TypeScript, Vitest, Supertest, existing export services, future Tauri packaging

---

## File Map

- Create: `server/services/app-settings.ts`
- Modify: `server/config.ts`
- Modify: `server/create-app.ts`
- Modify: `server/services/job-runner.ts`
- Modify: `shared/contracts.ts`
- Modify: `src/api.ts`
- Modify: `src/App.tsx`
- Modify: `src/App.css`
- Create: `desktop/README.md`
- Create: `skills/zsxq-automation-console/SKILL.md`
- Test: `tests/app-settings.test.ts`
- Test: `tests/app.int.test.ts`
- Test: `tests/job-runner.test.ts`

### Task 1: Add persisted app settings service

**Files:**
- Create: `server/services/app-settings.ts`
- Modify: `server/config.ts`
- Modify: `shared/contracts.ts`
- Test: `tests/app-settings.test.ts`

- [ ] **Step 1: Write the failing settings service test**

```ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createAppSettingsService } from '../server/services/app-settings.js'

describe('app settings service', () => {
  let tempDir: string
  let settingsPath: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zsxq-settings-'))
    settingsPath = path.join(tempDir, 'app-settings.json')
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('returns default settings when no persisted file exists', async () => {
    const service = createAppSettingsService({
      filePath: settingsPath,
      defaults: {
        preserveLogin: true,
        maxConcurrentGroups: 2,
        autoRetryCount: 2,
        markdownOutputDir: 'E:/tmp/output/md',
        htmlOutputDir: 'E:/tmp/output/html',
      },
    })

    const settings = await service.read()

    expect(settings.preserveLogin).toBe(true)
    expect(settings.maxConcurrentGroups).toBe(2)
    expect(settings.autoRetryCount).toBe(2)
    expect(settings.markdownOutputDir).toContain('/md')
    expect(settings.htmlOutputDir).toContain('/html')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/app-settings.test.ts`

Expected: FAIL because `app-settings.ts` does not exist yet.

- [ ] **Step 3: Implement the minimal settings service**

```ts
import fs from 'node:fs/promises'
import path from 'node:path'

import type { AppSettings } from '../../shared/contracts.js'

type CreateAppSettingsServiceOptions = {
  filePath: string
  defaults: AppSettings
}

export function createAppSettingsService(options: CreateAppSettingsServiceOptions) {
  async function read(): Promise<AppSettings> {
    try {
      const raw = await fs.readFile(options.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<AppSettings>
      return normalizeSettings({ ...options.defaults, ...parsed })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return normalizeSettings(options.defaults)
      }

      throw error
    }
  }

  async function save(input: Partial<AppSettings>): Promise<AppSettings> {
    const next = normalizeSettings({ ...(await read()), ...input })
    await fs.mkdir(path.dirname(options.filePath), { recursive: true })
    await fs.writeFile(options.filePath, JSON.stringify(next, null, 2), 'utf8')
    return next
  }

  return { read, save }
}

function normalizeSettings(input: AppSettings): AppSettings {
  return {
    preserveLogin: Boolean(input.preserveLogin),
    maxConcurrentGroups: Math.min(Math.max(Number(input.maxConcurrentGroups) || 2, 1), 6),
    autoRetryCount: Math.min(Math.max(Number(input.autoRetryCount) || 2, 0), 5),
    markdownOutputDir: String(input.markdownOutputDir),
    htmlOutputDir: String(input.htmlOutputDir),
  }
}
```

- [ ] **Step 4: Add shared settings contracts**

```ts
export type AppSettings = {
  preserveLogin: boolean
  maxConcurrentGroups: number
  autoRetryCount: number
  markdownOutputDir: string
  htmlOutputDir: string
}
```

- [ ] **Step 5: Wire settings defaults into runtime config**

```ts
export type RuntimeConfig = {
  port: number
  outputDir: string
  runtimeCredentialsPath?: string
  appSettingsPath: string
  zsxq: { ... }
}
```

- [ ] **Step 6: Run the focused tests**

Run: `npx vitest run tests/app-settings.test.ts`

Expected: PASS

### Task 2: Add settings API and Chinese settings UI

**Files:**
- Modify: `server/create-app.ts`
- Modify: `shared/contracts.ts`
- Modify: `src/api.ts`
- Modify: `src/App.tsx`
- Modify: `src/App.css`
- Test: `tests/app.int.test.ts`

- [ ] **Step 1: Write the failing API integration test**

```ts
it('reads and updates application settings', async () => {
  const app = createApp(config)

  const readResponse = await request(app).get('/api/app-settings')
  expect(readResponse.status).toBe(200)
  expect(readResponse.body.maxConcurrentGroups).toBe(2)

  const updateResponse = await request(app)
    .post('/api/app-settings')
    .send({ maxConcurrentGroups: 3, autoRetryCount: 1 })

  expect(updateResponse.status).toBe(200)
  expect(updateResponse.body.maxConcurrentGroups).toBe(3)
  expect(updateResponse.body.autoRetryCount).toBe(1)
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/app.int.test.ts`

Expected: FAIL because `/api/app-settings` does not exist yet.

- [ ] **Step 3: Add backend settings endpoints**

```ts
app.get('/api/app-settings', async (_request, response, next) => {
  try {
    response.json(await appSettingsService.read())
  } catch (error) {
    next(error)
  }
})

app.post('/api/app-settings', async (request, response, next) => {
  try {
    const bodySchema = z.object({
      preserveLogin: z.boolean().optional(),
      maxConcurrentGroups: z.number().int().min(1).max(6).optional(),
      autoRetryCount: z.number().int().min(0).max(5).optional(),
      markdownOutputDir: z.string().min(1).optional(),
      htmlOutputDir: z.string().min(1).optional(),
    })

    response.json(await appSettingsService.save(bodySchema.parse(request.body)))
  } catch (error) {
    next(error)
  }
})
```

- [ ] **Step 4: Add frontend API helpers**

```ts
export function fetchAppSettings(): Promise<AppSettings> {
  return requestJson<AppSettings>('/api/app-settings')
}

export function saveAppSettings(payload: Partial<AppSettings>): Promise<AppSettings> {
  return requestJson<AppSettings>('/api/app-settings', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}
```

- [ ] **Step 5: Render a fully Chinese settings panel**

```tsx
<section className="settings-panel">
  <div className="settings-panel__header">
    <h2>应用设置</h2>
    <p>保留登录、控制并发数，并分别设置 Markdown 与 HTML 导出目录。</p>
  </div>
  <label>
    <span>保留登录态</span>
    <input type="checkbox" checked={settings.preserveLogin} />
  </label>
</section>
```

- [ ] **Step 6: Run the focused tests and frontend build**

Run:

```powershell
npx vitest run tests/app.int.test.ts
npm run build
```

Expected:
- tests PASS
- build PASS

### Task 3: Route export outputs through settings-backed directories

**Files:**
- Modify: `server/services/job-runner.ts`
- Modify: `server/create-app.ts`
- Test: `tests/job-runner.test.ts`
- Test: `tests/app.int.test.ts`

- [ ] **Step 1: Write the failing job-runner test**

```ts
it('writes markdown and html outputs to independently configured directories', async () => {
  const runner = createJobRunner(config, {
    resolveOutputTargets: async () => ({
      markdownOutputDir: 'E:/tmp/export/md',
      htmlOutputDir: 'E:/tmp/export/html',
    }),
  })

  // assert markdown lands under md directory and html lands under html directory
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/job-runner.test.ts`

Expected: FAIL because the runner still writes through one output root.

- [ ] **Step 3: Extend job-runner with settings-backed output targets**

```ts
type OutputTargets = {
  markdownOutputDir: string
  htmlOutputDir: string
}

type CreateJobRunnerOptions = {
  resolveOutputTargets?: () => Promise<OutputTargets>
}
```

- [ ] **Step 4: Preserve existing default behavior**

```ts
const fallbackRoot = config.outputDir
return {
  markdownOutputDir: path.join(fallbackRoot, 'markdown'),
  htmlOutputDir: path.join(fallbackRoot, 'html'),
}
```

- [ ] **Step 5: Run focused tests**

Run:

```powershell
npx vitest run tests/job-runner.test.ts tests/app.int.test.ts
```

Expected: PASS

### Task 4: Add desktop-facing metadata and skill skeleton

**Files:**
- Modify: `shared/contracts.ts`
- Create: `desktop/README.md`
- Create: `skills/zsxq-automation-console/SKILL.md`

- [ ] **Step 1: Add stable packaging metadata**

```ts
export const DESKTOP_PACKAGE_TARGETS = ['windows-installer', 'windows-portable'] as const
export const SKILL_PACKAGE_MODE = 'core-plus-skeleton' as const
```

- [ ] **Step 2: Add desktop packaging readme**

```md
# 桌面版封装说明

- 主交付：Windows 安装包
- 兼容交付：绿色版
- 阅读站通过系统默认浏览器打开
```

- [ ] **Step 3: Add skill skeleton**

```md
# ZSXQ Automation Console

该 Skill 复用自动化控制台的抓取核心，支持列星球、抓取星球、查看状态等能力。
```

- [ ] **Step 4: Run the fastest relevant check**

Run: `npm run build`

Expected: PASS

### Task 5: Final regression checks

**Files:**
- Verify existing files only

- [ ] **Step 1: Run integration and service tests**

Run:

```powershell
npx vitest run tests/app-settings.test.ts tests/app.int.test.ts tests/job-runner.test.ts
```

Expected: PASS

- [ ] **Step 2: Run the frontend and server build**

Run:

```powershell
npm run build
```

Expected: PASS

- [ ] **Step 3: Run export smoke test**

Run:

```powershell
npm run export:group
```

Expected:
- PASS if current登录态有效
- 若因当前登录态失效导致 401，则记录为“外部认证状态阻塞”，不视为本轮代码回归

### Self-Review

- Spec coverage:
  - 桌面版安装包优先 + 绿色版兼容：Task 4
  - 默认浏览器打开阅读站：Task 2 / Task 4（保留桌面边界与入口）
  - 登录态默认保留但可选：Task 1 + Task 2
  - 多星球并发抓取、默认 2、可配置：Task 1 + Task 2
  - 失败先自动重试、再手动重试：Task 1 + Task 2
  - md/html 分开配置输出目录：Task 1 + Task 3
  - skill 版先做“可调用核心 + skill 骨架”：Task 4
- Placeholder scan:
  - 没有 `TODO`、`TBD` 或“稍后实现”
  - 每个任务都给出了文件、测试、命令和最小代码方向
- Type consistency:
  - `AppSettings` 作为统一配置类型
  - `resolveOutputTargets` 作为 job-runner 的新增扩展点
  - 桌面与 skill 封装元数据统一放在 `shared/contracts.ts`
