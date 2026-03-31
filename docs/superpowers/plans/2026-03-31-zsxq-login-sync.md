# ZSXQ Login Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a local "login and sync" flow that lets the user complete ZSXQ login in a controlled browser window and reuses the synced cookies for the existing import/download workflow without editing `.env`.

**Architecture:** Keep the current importer/exporter unchanged and add a separate auth lane. The backend stores runtime credentials in a local ignored file, exposes login session/status endpoints, and launches a controlled browser window for the user to log in. The frontend only starts the session, polls status, and shows sync state.

**Tech Stack:** Express, React, TypeScript, Zod, Vitest, Supertest, Playwright

---

### File Map

- Create: `server/services/runtime-credentials.ts`
- Create: `server/services/login-sync.ts`
- Modify: `server/config.ts`
- Modify: `server/create-app.ts`
- Modify: `shared/contracts.ts`
- Modify: `src/api.ts`
- Modify: `src/App.tsx`
- Modify: `src/App.css`
- Modify: `package.json`
- Modify: `.gitignore`
- Test: `tests/app.int.test.ts`
- Test: `tests/runtime-credentials.test.ts`
- Test: `tests/login-sync.test.ts`

### Task 1: Add runtime credential storage

**Files:**
- Create: `server/services/runtime-credentials.ts`
- Modify: `server/config.ts`
- Modify: `.gitignore`
- Test: `tests/runtime-credentials.test.ts`

- [ ] **Step 1: Write the failing storage tests**

```ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  loadRuntimeCredentials,
  saveRuntimeCredentials,
  type RuntimeCredentialsStore,
} from '../server/services/runtime-credentials.js'

describe('runtime credentials', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zsxq-runtime-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('returns empty state when the runtime credentials file does not exist', async () => {
    const state = await loadRuntimeCredentials(path.join(tempDir, '.local', 'credentials.json'))
    expect(state).toEqual({ zsxq: null })
  })

  it('persists and reloads zsxq credentials', async () => {
    const filePath = path.join(tempDir, '.local', 'credentials.json')
    const payload: RuntimeCredentialsStore = {
      zsxq: {
        accessToken: 'token',
        sessionId: 'session',
        updatedAt: '2026-03-31T12:00:00.000+08:00',
        source: 'playwright-sync',
      },
    }

    await saveRuntimeCredentials(filePath, payload)
    await expect(loadRuntimeCredentials(filePath)).resolves.toEqual(payload)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/runtime-credentials.test.ts`

Expected: FAIL because `runtime-credentials.ts` does not exist yet.

- [ ] **Step 3: Write the minimal storage implementation**

```ts
import fs from 'node:fs/promises'
import path from 'node:path'

export type RuntimeZsxqCredentials = {
  accessToken: string
  sessionId?: string
  updatedAt: string
  source: 'playwright-sync'
}

export type RuntimeCredentialsStore = {
  zsxq: RuntimeZsxqCredentials | null
}

const EMPTY_STORE: RuntimeCredentialsStore = { zsxq: null }

export async function loadRuntimeCredentials(filePath: string): Promise<RuntimeCredentialsStore> {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return JSON.parse(raw) as RuntimeCredentialsStore
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return EMPTY_STORE
    }
    throw error
  }
}

export async function saveRuntimeCredentials(
  filePath: string,
  payload: RuntimeCredentialsStore,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8')
}
```

- [ ] **Step 4: Merge runtime credentials into config loading**

```ts
const runtime = await loadRuntimeCredentials(runtimeCredentialsPath)

zsxq: {
  accessToken: runtime.zsxq?.accessToken ?? env.ZSXQ_ACCESS_TOKEN,
  sessionId: runtime.zsxq?.sessionId ?? env.ZSXQ_SESSION_ID,
  groupId: env.ZSXQ_GROUP_ID,
  // ...
}
```

- [ ] **Step 5: Ignore the runtime credential folder**

```gitignore
.local/
```

- [ ] **Step 6: Run tests to verify storage works**

Run: `npx vitest run tests/runtime-credentials.test.ts`

Expected: PASS

### Task 2: Add backend login session service

**Files:**
- Create: `server/services/login-sync.ts`
- Modify: `shared/contracts.ts`
- Test: `tests/login-sync.test.ts`

- [ ] **Step 1: Write the failing login session tests**

```ts
import { describe, expect, it } from 'vitest'

import { createLoginSyncService } from '../server/services/login-sync.js'

describe('login sync service', () => {
  it('creates a pending session and returns a launch url', () => {
    const service = createLoginSyncService({
      apiBaseUrl: 'http://127.0.0.1:8787',
      credentialsFilePath: 'E:/temp/.local/credentials.json',
    })

    const session = service.createSession()

    expect(session.status).toBe('pending')
    expect(session.launchUrl).toContain('/api/auth/launch/')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/login-sync.test.ts`

Expected: FAIL because `login-sync.ts` does not exist yet.

- [ ] **Step 3: Implement the in-memory session manager**

```ts
type AuthSessionStatus = 'pending' | 'running' | 'success' | 'failed'

type AuthSessionRecord = {
  id: string
  status: AuthSessionStatus
  createdAt: string
  updatedAt: string
  launchUrl: string
  error?: string
}

export function createLoginSyncService(config: { apiBaseUrl: string; credentialsFilePath: string }) {
  const sessions = new Map<string, AuthSessionRecord>()

  return {
    createSession() {
      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      const session = {
        id,
        status: 'pending' as const,
        createdAt: now,
        updatedAt: now,
        launchUrl: `${config.apiBaseUrl}/api/auth/launch/${id}`,
      }
      sessions.set(id, session)
      return session
    },
    getSession(id: string) {
      return sessions.get(id) ?? null
    },
    // more methods in Task 3
  }
}
```

- [ ] **Step 4: Add shared contract types**

```ts
export type AuthStatusResponse = {
  loggedIn: boolean
  sessionAvailable: boolean
  source?: string
  updatedAt?: string
}

export type AuthSessionResponse = {
  sessionId: string
  launchUrl: string
  status: 'pending' | 'running' | 'success' | 'failed'
  error?: string
}
```

- [ ] **Step 5: Run tests to verify session creation passes**

Run: `npx vitest run tests/login-sync.test.ts`

Expected: PASS

### Task 3: Add Playwright-backed login capture

**Files:**
- Modify: `server/services/login-sync.ts`
- Modify: `package.json`
- Test: `tests/login-sync.test.ts`

- [ ] **Step 1: Add the failing cookie capture test with a fake adapter**

```ts
it('marks the session successful when the browser adapter returns zsxq cookies', async () => {
  const service = createLoginSyncService({
    apiBaseUrl: 'http://127.0.0.1:8787',
    credentialsFilePath: 'E:/temp/.local/credentials.json',
    browserAdapter: {
      async runLoginFlow() {
        return {
          accessToken: 'token',
          sessionId: 'session',
        }
      },
    },
  })

  const session = service.createSession()
  await service.launchSession(session.id)

  const updated = service.getSession(session.id)
  expect(updated?.status).toBe('success')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/login-sync.test.ts`

Expected: FAIL because `launchSession` is not implemented yet.

- [ ] **Step 3: Add Playwright dependency**

```json
"dependencies": {
  "playwright": "^1.54.0"
}
```

- [ ] **Step 4: Implement browser-driven login capture**

```ts
async function runPlaywrightLoginFlow(): Promise<{ accessToken: string; sessionId?: string }> {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: false })
  const context = await browser.newContext()
  const page = await context.newPage()

  await page.goto('https://wx.zsxq.com', { waitUntil: 'domcontentloaded' })
  await page.waitForURL(/zsxq\.com/, { timeout: 10 * 60 * 1000 })

  const cookies = await context.cookies()
  const accessToken = cookies.find((cookie) => cookie.name === 'zsxq_access_token')?.value
  const sessionId = cookies.find((cookie) => cookie.name === 'zsxqsessionid')?.value

  if (!accessToken) {
    throw new Error('未检测到 zsxq_access_token，请确认已完成登录。')
  }

  await browser.close()
  return { accessToken, sessionId }
}
```

- [ ] **Step 5: Persist the captured credentials and update session state**

```ts
async launchSession(id: string) {
  const session = sessions.get(id)
  if (!session) throw new Error('Auth session not found')
  session.status = 'running'
  session.updatedAt = new Date().toISOString()

  try {
    const result = await browserAdapter.runLoginFlow()
    await saveRuntimeCredentials(config.credentialsFilePath, {
      zsxq: {
        accessToken: result.accessToken,
        sessionId: result.sessionId,
        updatedAt: new Date().toISOString(),
        source: 'playwright-sync',
      },
    })
    session.status = 'success'
    session.updatedAt = new Date().toISOString()
  } catch (error) {
    session.status = 'failed'
    session.error = error instanceof Error ? error.message : 'Login sync failed.'
    session.updatedAt = new Date().toISOString()
  }
}
```

- [ ] **Step 6: Run tests to verify cookie capture path passes**

Run: `npx vitest run tests/login-sync.test.ts tests/runtime-credentials.test.ts`

Expected: PASS

### Task 4: Expose auth endpoints in the backend

**Files:**
- Modify: `server/create-app.ts`
- Modify: `tests/app.int.test.ts`

- [ ] **Step 1: Add the failing API tests**

```ts
it('creates, polls, and reports auth session state', async () => {
  const app = createApp(config, {
    loginSyncService: fakeService,
  })

  const createResponse = await request(app).post('/api/auth/session').send({})
  expect(createResponse.status).toBe(201)

  const statusResponse = await request(app).get('/api/auth/status')
  expect(statusResponse.status).toBe(200)

  const sessionResponse = await request(app).get(`/api/auth/session/${createResponse.body.sessionId}`)
  expect(sessionResponse.status).toBe(200)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/app.int.test.ts`

Expected: FAIL because the auth routes do not exist yet.

- [ ] **Step 3: Add auth status and session routes**

```ts
app.get('/api/auth/status', async (_request, response, next) => {
  try {
    const authStatus = await loginSyncService.getAuthStatus()
    response.json(authStatus)
  } catch (error) {
    next(error)
  }
})

app.post('/api/auth/session', async (_request, response, next) => {
  try {
    const session = loginSyncService.createSession()
    void loginSyncService.launchSession(session.sessionId)
    response.status(201).json(session)
  } catch (error) {
    next(error)
  }
})

app.get('/api/auth/session/:id', async (request, response, next) => {
  try {
    const session = loginSyncService.getSession(request.params.id)
    if (!session) {
      response.status(404).json({ message: 'Auth session not found.' })
      return
    }
    response.json(session)
  } catch (error) {
    next(error)
  }
})
```

- [ ] **Step 4: Run integration tests**

Run: `npx vitest run tests/app.int.test.ts tests/login-sync.test.ts`

Expected: PASS

### Task 5: Add frontend login UI and polling

**Files:**
- Modify: `src/api.ts`
- Modify: `src/App.tsx`
- Modify: `src/App.css`

- [ ] **Step 1: Add the missing frontend API calls**

```ts
export function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return requestJson<AuthStatusResponse>('/api/auth/status')
}

export function startAuthSession(): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>('/api/auth/session', {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function fetchAuthSession(sessionId: string): Promise<AuthSessionResponse> {
  return requestJson<AuthSessionResponse>(`/api/auth/session/${sessionId}`)
}
```

- [ ] **Step 2: Add login state to the page**

```tsx
const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null)
const [authSession, setAuthSession] = useState<AuthSessionResponse | null>(null)

async function handleLoginSync() {
  const session = await startAuthSession()
  setAuthSession(session)
  window.open(session.launchUrl, 'zsxq-login-sync', 'width=1100,height=820')
}
```

- [ ] **Step 3: Poll session status until success or failure**

```tsx
useEffect(() => {
  if (!authSession || !['pending', 'running'].includes(authSession.status)) {
    return
  }

  const timer = window.setInterval(async () => {
    const next = await fetchAuthSession(authSession.sessionId)
    setAuthSession(next)
    if (next.status === 'success') {
      const status = await fetchAuthStatus()
      setAuthStatus(status)
      void refreshConfig()
    }
  }, 1500)

  return () => window.clearInterval(timer)
}, [authSession])
```

- [ ] **Step 4: Render the login card without exposing secrets**

```tsx
<div className="config-card">
  <p>登录状态</p>
  <strong>{authStatus?.loggedIn ? '已同步' : '未同步'}</strong>
  <span>{authStatus?.updatedAt ? `最近同步：${authStatus.updatedAt}` : '请先完成登录同步。'}</span>
</div>

<button className="button" onClick={() => void handleLoginSync()}>
  登录知识星球
</button>
```

- [ ] **Step 5: Run the fastest frontend verification**

Run: `npm run build`

Expected: PASS

### Task 6: Final verification

**Files:**
- Modify: `README.md` (optional, only if implementation matches docs)

- [ ] **Step 1: Run focused test suite**

Run: `npx vitest run tests/runtime-credentials.test.ts tests/login-sync.test.ts tests/app.int.test.ts`

Expected: PASS

- [ ] **Step 2: Run full build**

Run: `npm run build`

Expected: PASS

- [ ] **Step 3: Run the existing export smoke check**

Run: `npm run export:group`

Expected: PASS and existing import/download/export behavior remains intact.

- [ ] **Step 4: Manual verification**

Run:

```powershell
npm run dev
```

Manual checks:
- Open the tool page and confirm a new “登录知识星球” entry exists.
- Click it and verify a controlled browser window opens.
- Complete login and wait for the page to show synced status.
- Leave `.env` token blank and verify config status becomes ready from runtime credentials.
- Run one import + download cycle and confirm existing behavior still works.

