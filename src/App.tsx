import { startTransition, useEffect, useMemo, useState, type ReactNode } from 'react'
import './App.css'

import type { AuthSessionResponse, AuthStatusResponse, ConfigStatusResponse, ImportTopicsResponse, JobSnapshot } from '../shared/contracts'
import {
  fetchAuthSession,
  fetchAuthStatus,
  fetchConfigStatus,
  fetchJob,
  importTopics,
  openOutputDirectory,
  startAuthSession,
  startDownload,
} from './api'
import { extractorScript } from './extractorScript'

const initialImport: ImportTopicsResponse = {
  topics: [],
  invalidItems: [],
  duplicatesRemoved: 0,
}

function App() {
  const [configStatus, setConfigStatus] = useState<ConfigStatusResponse | null>(null)
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null)
  const [authSession, setAuthSession] = useState<AuthSessionResponse | null>(null)
  const [rawInput, setRawInput] = useState('')
  const [importResult, setImportResult] = useState<ImportTopicsResponse>(initialImport)
  const [activeJob, setActiveJob] = useState<JobSnapshot | null>(null)
  const [pendingAction, setPendingAction] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    void refreshConfig()
    void refreshAuthStatus()
  }, [])

  useEffect(() => {
    if (!activeJob || !['queued', 'running'].includes(activeJob.status)) {
      return undefined
    }

    const timer = window.setInterval(() => {
      void refreshJob(activeJob.jobId)
    }, 1600)

    return () => {
      window.clearInterval(timer)
    }
  }, [activeJob])

  useEffect(() => {
    if (!authSession || !['pending', 'running'].includes(authSession.status)) {
      return undefined
    }

    const timer = window.setInterval(() => {
      void refreshAuthSession(authSession.sessionId)
    }, 1600)

    return () => {
      window.clearInterval(timer)
    }
  }, [authSession])

  const readyCount = importResult.topics.length
  const canStart = readyCount > 0 && (configStatus?.ready ?? false) && pendingAction !== 'download'

  const progressPercent = useMemo(() => {
    if (!activeJob || activeJob.total === 0) {
      return 0
    }

    return Math.round((activeJob.completed / activeJob.total) * 100)
  }, [activeJob])

  async function refreshConfig() {
    try {
      const status = await fetchConfigStatus()
      setConfigStatus(status)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to load configuration status.')
    }
  }

  async function refreshAuthStatus() {
    try {
      const status = await fetchAuthStatus()
      setAuthStatus(status)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to load auth status.')
    }
  }

  async function refreshAuthSession(sessionId: string) {
    try {
      const session = await fetchAuthSession(sessionId)
      startTransition(() => {
        setAuthSession(session)
      })

      if (session.status === 'success') {
        await Promise.all([refreshAuthStatus(), refreshConfig()])
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to refresh auth session.')
    }
  }

  async function refreshJob(jobId: string) {
    try {
      const snapshot = await fetchJob(jobId)
      startTransition(() => {
        setActiveJob(snapshot)
      })
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to refresh job status.')
    }
  }

  async function handleImport() {
    setPendingAction('import')
    setErrorMessage(null)
    try {
      const result = await importTopics(rawInput)
      startTransition(() => {
        setImportResult(result)
      })
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to parse import payload.')
    } finally {
      setPendingAction(null)
    }
  }

  async function handleDownload() {
    setPendingAction('download')
    setErrorMessage(null)
    try {
      const response = await startDownload(importResult.topics)
      await refreshJob(response.jobId)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to start the download job.')
    } finally {
      setPendingAction(null)
    }
  }

  async function handleCopyScript() {
    setPendingAction('copy')
    try {
      await navigator.clipboard.writeText(extractorScript)
    } catch {
      setErrorMessage('Clipboard copy failed. Copy the script manually from the code panel.')
    } finally {
      setPendingAction(null)
    }
  }

  async function handleOpenOutput() {
    setPendingAction('open')
    try {
      await openOutputDirectory()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to open the output directory.')
    } finally {
      setPendingAction(null)
    }
  }

  async function handleLoginSync() {
    setPendingAction('auth')
    setErrorMessage(null)
    try {
      const session = await startAuthSession()
      startTransition(() => {
        setAuthSession(session)
      })
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to start login sync.')
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <div className="shell">
      <header className="hero">
        <div className="hero__copy">
          <p className="eyebrow">Knowledge Planet Capture Station</p>
          <h1>Turn manually loaded ZSXQ posts into a tidy local Markdown archive.</h1>
          <p className="hero__body">
            You handle login, group selection, and scrolling. After the feed finishes loading, the browser script exports
            the already triggered <code>topics?scope=all</code> list URLs. The backend then pulls every list JSON,
            merges them, dedupes by topic ID, and writes Markdown files locally.
          </p>
        </div>

        <div className="hero__metrics">
          <MetricCard label="Imported Topics" value={`${readyCount}`} hint="Ready for download" />
          <MetricCard label="Duplicates Removed" value={`${importResult.duplicatesRemoved}`} hint="Auto-deduped" />
          <MetricCard
            label="Runtime Status"
            value={configStatus?.ready ? 'READY' : 'WAIT'}
            hint={configStatus?.ready ? 'Secrets loaded' : 'Need .env'}
          />
        </div>
      </header>

      <main className="grid">
        <section className="panel panel--accent">
          <div className="panel__header">
            <div>
              <p className="panel__kicker">Step 1</p>
              <h2>Browser extractor</h2>
            </div>
            <button className="button button--ghost" onClick={() => void handleCopyScript()}>
              {pendingAction === 'copy' ? 'Copying...' : 'Copy console script'}
            </button>
          </div>

          <ol className="steps">
            <li>Open ZSXQ, log in, choose the target group, and scroll until all posts are visible.</li>
            <li>Press `F12`, paste the script into the browser Console, and run it once.</li>
            <li>The script exports the already triggered <code>topics?scope=all</code> request URLs whenever they are available.</li>
            <li>If the current page history is empty, the same script auto-installs a recorder for later scroll-triggered requests.</li>
            <li>Run the same script again after a little more scrolling to export the accumulated URL array.</li>
            <li>Paste that URL array here.</li>
            <li>The backend automatically loads every list URL, merges the returned JSON, and removes duplicates.</li>
            <li>Raw Response JSON from Network still works as a fallback if you ever need it.</li>
          </ol>

          <textarea className="codebox" value={extractorScript} readOnly spellCheck={false} />
        </section>

        <section className="panel">
          <div className="panel__header">
            <div>
              <p className="panel__kicker">Step 2</p>
              <h2>Import topic payload</h2>
            </div>
            <button className="button" onClick={() => void handleImport()}>
              {pendingAction === 'import' ? 'Parsing...' : 'Parse and preview'}
            </button>
          </div>

          <textarea
            className="pastebox"
            value={rawInput}
            onChange={(event) => setRawInput(event.target.value)}
            placeholder="Paste the browser script's URL array here. Raw resp_data.topics JSON and direct topic URLs also still work."
          />

          <div className="status-row">
            <StatusPill label="Valid" value={`${importResult.topics.length}`} tone="good" />
            <StatusPill label="Invalid" value={`${importResult.invalidItems.length}`} tone="warn" />
            <StatusPill label="Duplicates" value={`${importResult.duplicatesRemoved}`} tone="neutral" />
          </div>

          <PreviewList title="Preview: first 8 topics" emptyText="No parsed topics yet.">
            {importResult.topics.slice(0, 8).map((topic) => (
              <li key={topic.topicId}>
                <strong>{topic.topicId}</strong>
                <span>{topic.titleHint ?? topic.url ?? 'No title hint available.'}</span>
              </li>
            ))}
          </PreviewList>

          <PreviewList title="Invalid items" emptyText="No invalid rows were detected.">
            {importResult.invalidItems.slice(0, 8).map((item, index) => (
              <li key={`${item.raw}-${index}`}>
                <strong>{item.reason}</strong>
                <span>{item.raw}</span>
              </li>
            ))}
          </PreviewList>
        </section>

        <section className="panel">
          <div className="panel__header">
            <div>
              <p className="panel__kicker">Step 3</p>
              <h2>Runtime secrets and output</h2>
            </div>
            <button className="button button--ghost" onClick={() => void refreshConfig()}>
              Refresh status
            </button>
          </div>

          <div className="config-card">
            <p>Output directory</p>
            <strong>{configStatus?.outputDir ?? 'Loading...'}</strong>
          </div>

          <div className="config-card">
            <p>Target group ID</p>
            <strong>{configStatus?.groupId ?? 'Not configured'}</strong>
          </div>

          <div className="config-card">
            <p>Missing variables</p>
            <strong>
              {configStatus?.missing.length
                ? configStatus.missing.join(', ')
                : 'ZSXQ_ACCESS_TOKEN / ZSXQ_GROUP_ID (session optional)'}
            </strong>
          </div>

          <div className="config-card">
            <p>Login sync</p>
            <strong>{authStatus?.loggedIn ? '已同步登录态' : '未同步登录态'}</strong>
            <span className="config-card__subtle">
              {authSession?.status === 'running'
                ? '登录窗口已打开，请在弹出的浏览器里完成知识星球登录。'
                : authSession?.status === 'failed'
                  ? authSession.error ?? '登录同步失败，请重试。'
                  : authStatus?.updatedAt
                    ? `最近同步：${new Date(authStatus.updatedAt).toLocaleString()}`
                    : '点击按钮后会打开一个受控浏览器窗口，并自动同步 cookie。'}
            </span>
          </div>

          <div className="action-row">
            <button className="button" disabled={!canStart} onClick={() => void handleDownload()}>
              {pendingAction === 'download' ? 'Starting...' : 'Start batch download'}
            </button>
            <button className="button button--ghost" onClick={() => void handleLoginSync()}>
              {pendingAction === 'auth'
                ? '启动中...'
                : authStatus?.loggedIn
                  ? '重新同步登录'
                  : '登录知识星球'}
            </button>
            <button className="button button--ghost" onClick={() => void handleOpenOutput()}>
              Open output folder
            </button>
          </div>

          <p className="caption">登录态优先从本地运行态凭证读取，`.env` 继续作为兜底，不会在页面里展示明文 cookie。</p>
        </section>

        <section className="panel panel--wide">
          <div className="panel__header">
            <div>
              <p className="panel__kicker">Step 4</p>
              <h2>Job progress</h2>
            </div>
            {activeJob ? <span className={`job-badge job-badge--${activeJob.status}`}>{activeJob.status}</span> : null}
          </div>

          {activeJob ? (
            <>
              <div className="progress">
                <div className="progress__fill" style={{ width: `${progressPercent}%` }} />
              </div>

              <div className="status-row">
                <StatusPill label="Completed" value={`${activeJob.completed}/${activeJob.total}`} tone="neutral" />
                <StatusPill label="Success" value={`${activeJob.successful}`} tone="good" />
                <StatusPill label="Failed" value={`${activeJob.failed}`} tone="warn" />
              </div>

              {activeJob.error ? <p className="error-box">{activeJob.error}</p> : null}

              <PreviewList title="Latest results" emptyText="Results will appear here as the job progresses.">
                {activeJob.results.slice(-10).reverse().map((result) => (
                  <li key={`${result.topicId}-${result.status}`}>
                    <strong>{result.title ?? result.topicId}</strong>
                    <span>{result.status === 'success' ? result.filePath : result.reason}</span>
                  </li>
                ))}
              </PreviewList>
            </>
          ) : (
            <p className="empty-copy">Start a download job to watch progress, failures, and output paths in real time.</p>
          )}
        </section>
      </main>

      {errorMessage ? <div className="toast">{errorMessage}</div> : null}
    </div>
  )
}

function MetricCard(props: { label: string; value: string; hint: string }) {
  return (
    <article className="metric">
      <p>{props.label}</p>
      <strong>{props.value}</strong>
      <span>{props.hint}</span>
    </article>
  )
}

function StatusPill(props: { label: string; value: string; tone: 'good' | 'warn' | 'neutral' }) {
  return (
    <div className={`pill pill--${props.tone}`}>
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  )
}

function PreviewList(props: { title: string; emptyText: string; children: ReactNode }) {
  const childArray = Array.isArray(props.children) ? props.children.filter(Boolean) : [props.children].filter(Boolean)

  return (
    <section className="preview">
      <h3>{props.title}</h3>
      {childArray.length > 0 ? <ul>{props.children}</ul> : <p className="empty-copy">{props.emptyText}</p>}
    </section>
  )
}

export default App
