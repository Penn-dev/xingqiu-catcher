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
    const parsed = JSON.parse(raw) as RuntimeCredentialsStore
    return {
      zsxq: parsed?.zsxq ?? null,
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return EMPTY_STORE
    }

    throw error
  }
}

export async function saveRuntimeCredentials(filePath: string, payload: RuntimeCredentialsStore): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8')
}
