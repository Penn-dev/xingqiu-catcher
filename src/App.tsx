import { startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'

import type { AppSettings, AuthSessionResponse, AuthStatusResponse, GroupStatusCard, GroupStatusResponse, JobSnapshot } from '../shared/contracts'
import { ApiError, cancelJob, fetchAppSettings, fetchAuthSession, fetchAuthStatus, fetchGroupCards, fetchJob, openFileTarget, openGroupPageMode, openOutputDirectory, saveAppSettings, startAuthSession, syncGroup } from './api'
import { formatAuthSource } from './app-ui'
import { countGroupsByState, getBatchSyncTargets } from './group-board'
import { countFinishedTasks, countRunningTasks, getLatestTask, getPollableJobIds, getStoppableTasks, mergeGroupTaskSnapshot, upsertGroupTask, type GroupTaskItem } from './task-board'
import { buildBatchConfirmMessage, formatJobPhase, resolveSyncMode } from './sync-actions'

type GroupTab = 'joined' | 'managed'
type GroupSort = 'priority' | 'name' | 'recentExport'

function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null)
  const [authSession, setAuthSession] = useState<AuthSessionResponse | null>(null)
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null)
  const [groupCards, setGroupCards] = useState<GroupStatusCard[]>([])
  const [groupCardsUpdatedAt, setGroupCardsUpdatedAt] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<GroupTab>('joined')
  const [groupSearch, setGroupSearch] = useState('')
  const [groupSort, setGroupSort] = useState<GroupSort>('priority')
  const [groupTasks, setGroupTasks] = useState<GroupTaskItem[]>([])
  const [syncingGroupIds, setSyncingGroupIds] = useState<string[]>([])
  const [openingGroupIds, setOpeningGroupIds] = useState<string[]>([])
  const [pageModeGroupIds, setPageModeGroupIds] = useState<string[]>([])
  const [stoppingJobIds, setStoppingJobIds] = useState<string[]>([])
  const [pendingAction, setPendingAction] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await fetchAuthStatus()
      startTransition(() => {
        setAuthStatus(status)
      })
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '加载登录状态失败。'))
    }
  }, [])

  const refreshAppSettings = useCallback(async () => {
    try {
      const settings = await fetchAppSettings()
      startTransition(() => {
        setAppSettings(settings)
      })
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '加载应用设置失败。'))
    }
  }, [])

  const refreshGroupCards = useCallback(async () => {
    setPendingAction('groups')
    setErrorMessage(null)

    try {
      const response = await fetchGroupCards()
      startTransition(() => {
        setGroupCards(flattenGroupCards(response))
        setGroupCardsUpdatedAt(response.updatedAt ?? new Date().toISOString())
      })
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '加载星球列表失败。'))
    } finally {
      setPendingAction(null)
    }
  }, [])

  const refreshAuthSession = useCallback(
    async (sessionId: string) => {
      try {
        const session = await fetchAuthSession(sessionId)
        startTransition(() => {
          setAuthSession(session)
        })

        if (session.status === 'success') {
          await Promise.all([refreshAuthStatus(), refreshGroupCards()])
        }
      } catch (error) {
        if (isNotFound(error)) {
          return
        }

        setErrorMessage(resolveErrorMessage(error, '刷新登录同步状态失败。'))
      }
    },
    [refreshAuthStatus, refreshGroupCards],
  )

  const refreshGroupJob = useCallback(
    async (jobId: string) => {
      try {
        const snapshot = await fetchJob(jobId)
        startTransition(() => {
          setGroupTasks((current) => mergeGroupTaskSnapshot(current, jobId, snapshot))
        })

        if (!['queued', 'running'].includes(snapshot.status)) {
          await refreshGroupCards()
        }
      } catch (error) {
        if (isNotFound(error)) {
          return
        }

        setErrorMessage(resolveErrorMessage(error, '刷新任务进度失败。'))
      }
    },
    [refreshGroupCards],
  )

  useEffect(() => {
    void refreshAuthStatus()
    void refreshAppSettings()
  }, [refreshAuthStatus, refreshAppSettings])

  useEffect(() => {
    if (!authStatus?.loggedIn) {
      startTransition(() => {
        setGroupCards([])
        setGroupCardsUpdatedAt(null)
      })
      return
    }

    void refreshGroupCards()
  }, [authStatus?.loggedIn, refreshGroupCards])

  useEffect(() => {
    const sessionId = authSession?.sessionId
    const sessionStatus = authSession?.status
    if (!sessionId || !sessionStatus || !['pending', 'running'].includes(sessionStatus)) {
      return undefined
    }

    void refreshAuthSession(sessionId)
    const timer = window.setInterval(() => {
      void refreshAuthSession(sessionId)
    }, 1600)

    return () => {
      window.clearInterval(timer)
    }
  }, [authSession?.sessionId, authSession?.status, refreshAuthSession])

  const pollableJobIds = useMemo(() => getPollableJobIds(groupTasks), [groupTasks])

  useEffect(() => {
    if (pollableJobIds.length === 0) {
      return undefined
    }

    for (const jobId of pollableJobIds) {
      void refreshGroupJob(jobId)
    }

    const timer = window.setInterval(() => {
      for (const jobId of pollableJobIds) {
        void refreshGroupJob(jobId)
      }
    }, 1600)

    return () => {
      window.clearInterval(timer)
    }
  }, [pollableJobIds, refreshGroupJob])

  const visibleGroupCards = useMemo(() => {
    const query = groupSearch.trim().toLowerCase()

    return groupCards
      .filter((card) => card.membership === activeTab)
      .filter((card) => {
        if (!query) {
          return true
        }

        return [card.name, card.description, card.groupId].join(' ').toLowerCase().includes(query)
      })
      .sort((left, right) => compareGroupCards(left, right, groupSort))
  }, [activeTab, groupCards, groupSearch, groupSort])
  const groupStateSummary = useMemo(() => countGroupsByState(visibleGroupCards), [visibleGroupCards])
  const updatableBatchTargets = useMemo(
    () => getBatchSyncTargets(visibleGroupCards, groupTasks, syncingGroupIds, 'updatable'),
    [visibleGroupCards, groupTasks, syncingGroupIds],
  )
  const visibleBatchTargets = useMemo(
    () => getBatchSyncTargets(visibleGroupCards, groupTasks, syncingGroupIds, 'visible'),
    [visibleGroupCards, groupTasks, syncingGroupIds],
  )

  const joinedCount = useMemo(() => groupCards.filter((card) => card.membership === 'joined').length, [groupCards])
  const managedCount = useMemo(() => groupCards.filter((card) => card.membership === 'managed').length, [groupCards])
  const latestTask = useMemo(() => getLatestTask(groupTasks), [groupTasks])
  const stoppableTasks = useMemo(() => getStoppableTasks(groupTasks), [groupTasks])
  const groupCardMap = useMemo(() => new Map(groupCards.map((card) => [card.groupId, card])), [groupCards])
  const latestSnapshot = latestTask?.job ?? null
  const runningTaskCount = useMemo(() => countRunningTasks(groupTasks), [groupTasks])
  const finishedTaskCount = useMemo(() => countFinishedTasks(groupTasks), [groupTasks])
  const recentSyncText = useMemo(
    () => formatRecentSyncTime(authStatus, groupCardsUpdatedAt, latestSnapshot),
    [authStatus, groupCardsUpdatedAt, latestSnapshot],
  )
  const taskStatusText =
    runningTaskCount > 0
      ? `${formatJobPhase(latestSnapshot?.phase ?? 'queued')}（${runningTaskCount} 个）`
      : latestSnapshot
        ? formatJobStatus(latestSnapshot.status, latestSnapshot.phase)
        : '等待任务进度'
  const taskStatusTone = runningTaskCount > 0 ? 'neutral' : latestSnapshot ? getJobTone(latestSnapshot.status) : 'neutral'
  const progressPercent = latestSnapshot ? Math.round((latestSnapshot.completed / Math.max(latestSnapshot.total, 1)) * 100) : 0
  const latestError = latestSnapshot?.error ?? findLatestFailedReason(latestSnapshot?.results ?? []) ?? '暂无错误'

  async function handleLoginSync() {
    setPendingAction('auth')
    setErrorMessage(null)

    try {
      const session = await startAuthSession()
      startTransition(() => {
        setAuthSession(session)
      })
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '启动登录同步失败。'))
    } finally {
      setPendingAction(null)
    }
  }

  async function handleOpenOutput() {
    setPendingAction('output')
    setErrorMessage(null)

    try {
      await openOutputDirectory()
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '打开导出目录失败。'))
    } finally {
      setPendingAction(null)
    }
  }

  async function handleSaveSettings() {
    if (!appSettings) {
      return
    }

    setPendingAction('settings')
    setErrorMessage(null)

    try {
      const saved = await saveAppSettings(appSettings)
      startTransition(() => {
        setAppSettings(saved)
      })
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '保存应用设置失败。'))
    } finally {
      setPendingAction(null)
    }
  }

  async function startGroupSync(card: GroupStatusCard, options: { suppressErrorToast?: boolean } = {}) {
    setSyncingGroupIds((current) => (current.includes(card.groupId) ? current : [...current, card.groupId]))
    if (!options.suppressErrorToast) {
      setErrorMessage(null)
    }

    try {
      const syncOptions = resolveSyncMode(card)
      const response = await syncGroup(card.groupId, {
        groupName: card.name,
        groupDescription: card.description || undefined,
        mode: syncOptions.mode,
        since: syncOptions.since,
      })

      startTransition(() => {
        setGroupTasks((current) =>
          upsertGroupTask(current, {
            groupId: card.groupId,
            groupName: card.name,
            jobId: response.jobId,
            job: null,
            createdAt: new Date().toISOString(),
          }),
        )
      })
      return true
    } catch (error) {
      if (!options.suppressErrorToast) {
        setErrorMessage(resolveErrorMessage(error, '启动星球抓取失败。'))
      }
      throw error
    } finally {
      setSyncingGroupIds((current) => current.filter((groupId) => groupId !== card.groupId))
    }
  }

  async function handleSyncGroup(card: GroupStatusCard) {
    try {
      await startGroupSync(card)
    } catch {
      // 单个星球启动失败时，错误文案已经在内部处理。
    }
  }

  async function handleSyncBatch(cards: GroupStatusCard[], mode: 'updatable' | 'visible') {
    if (cards.length === 0) {
      return
    }

    if (!window.confirm(buildBatchConfirmMessage(mode, cards.length))) {
      return
    }

    setPendingAction(mode === 'updatable' ? 'batch-updatable' : 'batch-visible')
    setErrorMessage(null)

    const results = await Promise.allSettled(cards.map(async (card) => startGroupSync(card, { suppressErrorToast: true })))
    const failedCount = results.filter((result) => result.status === 'rejected').length

    if (failedCount > 0) {
      setErrorMessage(`批量任务已启动 ${cards.length - failedCount} 个星球，${failedCount} 个启动失败。`)
    }

    setPendingAction(null)
  }

  async function handleCancelTask(task: GroupTaskItem) {
    setStoppingJobIds((current) => (current.includes(task.jobId) ? current : [...current, task.jobId]))
    setErrorMessage(null)

    try {
      const snapshot = await cancelJob(task.jobId)
      startTransition(() => {
        setGroupTasks((current) => mergeGroupTaskSnapshot(current, task.jobId, snapshot))
      })
      await refreshGroupCards()
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '停止抓取失败。'))
    } finally {
      setStoppingJobIds((current) => current.filter((jobId) => jobId !== task.jobId))
    }
  }

  async function handleCancelAllTasks() {
    if (stoppableTasks.length === 0) {
      return
    }

    if (!window.confirm(`即将停止 ${stoppableTasks.length} 个进行中或排队中的任务，确认继续吗？`)) {
      return
    }

    setPendingAction('cancel-all')
    setErrorMessage(null)

    try {
      const snapshots = await Promise.all(stoppableTasks.map((task) => cancelJob(task.jobId)))
      startTransition(() => {
        setGroupTasks((current) =>
          snapshots.reduce((next, snapshot, index) => mergeGroupTaskSnapshot(next, stoppableTasks[index]!.jobId, snapshot), current),
        )
      })
      await refreshGroupCards()
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '全部停止失败。'))
    } finally {
      setPendingAction(null)
    }
  }

  async function handleOpenLocalHome(card: GroupStatusCard) {
    if (!card.localHomePath) {
      return
    }

    setOpeningGroupIds((current) => (current.includes(card.groupId) ? current : [...current, card.groupId]))
    setErrorMessage(null)

    try {
      await openFileTarget(card.localHomePath, false)
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '打开本地主页失败。'))
    } finally {
      setOpeningGroupIds((current) => current.filter((groupId) => groupId !== card.groupId))
    }
  }

  async function handleOpenPageMode(groupId: string) {
    setPageModeGroupIds((current) => (current.includes(groupId) ? current : [...current, groupId]))
    setErrorMessage(null)

    try {
      await openGroupPageMode(groupId)
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '打开页面兜底模式失败。'))
    } finally {
      setPageModeGroupIds((current) => current.filter((currentGroupId) => currentGroupId !== groupId))
    }
  }

  async function handleRetryTask(task: GroupTaskItem) {
    const card = groupCardMap.get(task.groupId)
    if (card) {
      await handleSyncGroup(card)
      return
    }

    const fallbackCard: GroupStatusCard = {
      groupId: task.groupId,
      name: task.groupName,
      description: '',
      membership: activeTab,
      localTopicCount: 0,
      state: '未下载',
    }

    await handleSyncGroup(fallbackCard)
  }

  return (
    <div className="console-shell">
      <header className="hero-banner">
        <div className="hero-banner__copy">
          <p className="eyebrow">知识星球自动化控制台</p>
          <h1>星球同步控制台</h1>
          <p className="hero-banner__lead">
            登录同步、星球列表和抓取任务放在同一屏查看。先登录，再选星球，然后一键抓取或更新本地导出。
          </p>

          <div className="hero-banner__status-row">
            <InfoChip label="登录状态" value={authStatus?.loggedIn ? '已登录' : '未登录'} tone={authStatus?.loggedIn ? 'good' : 'warn'} />
            <InfoChip label="最近同步时间" value={recentSyncText} tone="neutral" />
            <InfoChip label="星球数量" value={`${groupCards.length}`} tone="neutral" />
          </div>

          <p className="hero-banner__subtle">
            {authStatus?.source ? `同步来源：${formatAuthSource(authStatus.source)}` : '先完成登录同步，再刷新星球列表。'}
          </p>
        </div>

        <div className="hero-banner__actions">
          <button className="button" onClick={() => void handleLoginSync()} disabled={pendingAction === 'auth'}>
            {pendingAction === 'auth' ? '正在同步...' : authStatus?.loggedIn ? '重新同步' : '登录知识星球'}
          </button>
          <button className="button button--ghost" onClick={() => void refreshGroupCards()} disabled={pendingAction === 'groups'}>
            {pendingAction === 'groups' ? '正在刷新...' : '刷新星球列表'}
          </button>
          <button className="button button--ghost" onClick={() => void handleOpenOutput()} disabled={pendingAction === 'output'}>
            {pendingAction === 'output' ? '正在打开...' : '打开导出目录'}
          </button>
        </div>
      </header>

      <main className="console-grid">
        <section className="panel panel--list">
          <div className="panel__header">
            <div>
              <p className="panel__kicker">星球列表</p>
              <h2>我加入的星球 / 我创建或管理的星球</h2>
            </div>

            <div className="panel__tools">
              <label className="field">
                <span>搜索</span>
                <input
                  type="search"
                  value={groupSearch}
                  onChange={(event) => setGroupSearch(event.target.value)}
                  placeholder="输入星球名称、简介或星球 ID"
                />
              </label>

              <label className="field">
                <span>排序</span>
                <select value={groupSort} onChange={(event) => setGroupSort(event.target.value as GroupSort)}>
                  <option value="priority">优先显示可更新</option>
                  <option value="name">按名称</option>
                  <option value="recentExport">按最近导出</option>
                </select>
              </label>
            </div>
          </div>

          <div className="list-actions">
            <div className="list-actions__summary">
              <InfoChip label="当前列表" value={`${groupStateSummary.total}`} tone="neutral" />
              <InfoChip label="待抓取" value={`${groupStateSummary.pending}`} tone={groupStateSummary.pending > 0 ? 'warn' : 'neutral'} />
              <InfoChip label="可更新" value={`${groupStateSummary.updatable}`} tone={groupStateSummary.updatable > 0 ? 'warn' : 'neutral'} />
              <InfoChip label="已最新" value={`${groupStateSummary.latest}`} tone="good" />
            </div>

            <div className="list-actions__buttons">
              <button
                className="button button--ghost"
                onClick={() => void refreshGroupCards()}
                disabled={pendingAction === 'groups'}
              >
                {pendingAction === 'groups' ? '正在刷新...' : '刷新状态'}
              </button>
              <button
                className="button button--ghost"
                onClick={() => void handleSyncBatch(updatableBatchTargets, 'updatable')}
                disabled={updatableBatchTargets.length === 0 || pendingAction === 'batch-updatable'}
              >
                {pendingAction === 'batch-updatable' ? '正在启动...' : `抓取可更新（${updatableBatchTargets.length}）`}
              </button>
              <button
                className="button"
                onClick={() => void handleSyncBatch(visibleBatchTargets, 'visible')}
                disabled={visibleBatchTargets.length === 0 || pendingAction === 'batch-visible'}
              >
                {pendingAction === 'batch-visible' ? '正在启动...' : `抓取当前列表（${visibleBatchTargets.length}）`}
              </button>
            </div>
          </div>

          <div className="tabs">
            <button className={`tab ${activeTab === 'joined' ? 'tab--active' : ''}`} onClick={() => setActiveTab('joined')}>
              我加入的星球 <span>{joinedCount}</span>
            </button>
            <button className={`tab ${activeTab === 'managed' ? 'tab--active' : ''}`} onClick={() => setActiveTab('managed')}>
              我创建或管理的星球 <span>{managedCount}</span>
            </button>
          </div>

          {visibleGroupCards.length > 0 ? (
            <div className="card-grid">
              {visibleGroupCards.map((card) => {
                const stateText = resolveGroupState(card)
                const statusTone = getStateTone(stateText)
                const isSyncing = syncingGroupIds.includes(card.groupId)
                const isOpening = openingGroupIds.includes(card.groupId)
                const isPageModeOpening = pageModeGroupIds.includes(card.groupId)
                const activeTask = getActiveTaskForGroup(groupTasks, card.groupId)

                return (
                  <article key={card.groupId} className={`group-card ${isTrackedTaskGroup(groupTasks, card.groupId) ? 'group-card--active' : ''}`}>
                    <div className="group-card__top">
                      <div>
                        <h3>{card.name}</h3>
                        <p>{card.description || '暂无简介'}</p>
                      </div>
                      <StatusPill label="状态" value={stateText} tone={statusTone} />
                    </div>

                    <div className="group-card__meta">
                      <MetaRow label="星球 ID" value={card.groupId} />
                      <MetaRow label="本地帖子数" value={formatCount(card.localTopicCount)} />
                      <MetaRow label="线上帖子数" value={formatCount(card.remoteTopicCount, true)} />
                      <MetaRow label="上次导出时间" value={formatDateTime(card.exportedAt ?? card.localLatestTime)} />
                    </div>

                    <div className="group-card__actions">
                      <button className="button" onClick={() => void handleSyncGroup(card)} disabled={isSyncing || Boolean(activeTask)}>
                        {isSyncing || activeTask ? '抓取中...' : stateText === '未下载' ? '抓取' : '更新'}
                      </button>
                      {activeTask ? (
                        <button
                          className="button button--ghost"
                          onClick={() => void handleCancelTask(activeTask)}
                          disabled={stoppingJobIds.includes(activeTask.jobId)}
                        >
                          {stoppingJobIds.includes(activeTask.jobId) ? '正在停止...' : '停止抓取'}
                        </button>
                      ) : null}
                      {card.localHomePath ? (
                        <button className="button button--ghost" onClick={() => void handleOpenLocalHome(card)} disabled={isOpening}>
                          {isOpening ? '正在打开...' : '打开本地主页'}
                        </button>
                      ) : (
                        <button className="button button--ghost" disabled>
                          暂无本地主页
                        </button>
                      )}
                      <button className="button button--ghost" onClick={() => void handleOpenPageMode(card.groupId)} disabled={isPageModeOpening}>
                        {isPageModeOpening ? '正在打开...' : '页面兜底'}
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          ) : (
            <EmptyState title="没有找到星球" description="试试换个关键词，或者刷新一次星球列表。" />
          )}
        </section>

        <section className="panel panel--task">
          <section className="settings-card">
            <div className="panel__header">
              <div>
                <p className="panel__kicker">应用设置</p>
                <h2>桌面版预留配置</h2>
              </div>
              <button className="button" onClick={() => void handleSaveSettings()} disabled={!appSettings || pendingAction === 'settings'}>
                {pendingAction === 'settings' ? '正在保存...' : '保存设置'}
              </button>
            </div>

            {appSettings ? (
              <div className="settings-grid">
                <label className="field field--checkbox">
                  <span>保留登录态</span>
                  <input
                    type="checkbox"
                    checked={appSettings.preserveLogin}
                    onChange={(event) =>
                      setAppSettings((current) =>
                        current
                          ? {
                              ...current,
                              preserveLogin: event.target.checked,
                            }
                          : current,
                      )
                    }
                  />
                </label>

                <label className="field">
                  <span>并发抓取数</span>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={appSettings.maxConcurrentGroups}
                    onChange={(event) =>
                      setAppSettings((current) =>
                        current
                          ? {
                              ...current,
                              maxConcurrentGroups: Number(event.target.value || current.maxConcurrentGroups),
                            }
                          : current,
                      )
                    }
                  />
                </label>

                <label className="field">
                  <span>自动重试次数</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    value={appSettings.autoRetryCount}
                    onChange={(event) =>
                      setAppSettings((current) =>
                        current
                          ? {
                              ...current,
                              autoRetryCount: Number(event.target.value || current.autoRetryCount),
                            }
                          : current,
                      )
                    }
                  />
                </label>

                <label className="field field--full">
                  <span>Markdown 导出目录</span>
                  <input
                    type="text"
                    value={appSettings.markdownOutputDir}
                    onChange={(event) =>
                      setAppSettings((current) =>
                        current
                          ? {
                              ...current,
                              markdownOutputDir: event.target.value,
                            }
                          : current,
                      )
                    }
                  />
                </label>

                <label className="field field--full">
                  <span>HTML 导出目录</span>
                  <input
                    type="text"
                    value={appSettings.htmlOutputDir}
                    onChange={(event) =>
                      setAppSettings((current) =>
                        current
                          ? {
                              ...current,
                              htmlOutputDir: event.target.value,
                            }
                          : current,
                      )
                    }
                  />
                </label>
              </div>
            ) : (
              <EmptyState title="暂无应用设置" description="工具启动后会自动读取本地设置，你也可以在这里修改后保存。" compact />
            )}
          </section>

          <div className="panel__header">
            <div>
              <p className="panel__kicker">任务区</p>
              <h2>当前抓取任务</h2>
            </div>
            <div className="panel__header-actions">
              <StatusPill label="任务状态" value={taskStatusText} tone={taskStatusTone} />
              {stoppableTasks.length > 0 ? (
                <button className="button button--ghost" onClick={() => void handleCancelAllTasks()} disabled={pendingAction === 'cancel-all'}>
                  {pendingAction === 'cancel-all' ? '正在停止...' : '全部停止'}
                </button>
              ) : null}
            </div>
          </div>

          {groupTasks.length > 0 ? (
            <>
              <div className="task-summary">
                <div>
                  <p>最近任务</p>
                  <strong>{latestTask?.groupName ?? '暂无任务'}</strong>
                  <span>{latestTask ? `星球 ID：${latestTask.groupId}` : '等待新的抓取任务'}</span>
                  <span>{latestTask ? `任务编号：${latestTask.jobId}` : '任务创建后会显示在这里'}</span>
                </div>

                <div className="task-summary__meta">
                  <InfoChip label="进行中" value={`${runningTaskCount}`} tone="neutral" />
                  <InfoChip label="已完成" value={`${finishedTaskCount}`} tone="good" />
                  <InfoChip label="累计任务" value={`${groupTasks.length}`} tone="neutral" />
                </div>
              </div>

              <div className="progress-bar" aria-label="最近任务进度">
                <div className="progress-bar__fill" style={{ width: `${progressPercent}%` }} />
              </div>

              <div className="task-stats">
                <StatCard label="开始时间" value={formatDateTime(latestSnapshot?.startedAt)} />
                <StatCard label="结束时间" value={formatDateTime(latestSnapshot?.endedAt)} />
                <StatCard label="导出目录" value={latestSnapshot?.outputDir ?? '等待任务返回'} />
              </div>

              <section className="task-block">
                <h3>任务列表</h3>
                <div className="task-list">
                  {groupTasks.map((task) => {
                    const snapshot = task.job
                    const statusText = snapshot ? formatJobStatus(snapshot.status, snapshot.phase) : '等待排队'
                    const statusTone = snapshot ? getJobTone(snapshot.status) : 'neutral'
                    const phaseText = snapshot ? formatJobPhase(snapshot.phase) : '准备任务'
                    const progress = snapshot ? `${snapshot.completed}/${snapshot.total}` : '等待中'
                    const latestTaskFailure = snapshot?.error ?? findLatestFailedReason(snapshot?.results ?? [])
                    const canRetry = !snapshot || snapshot.status === 'failed'
                    const isRetrying = syncingGroupIds.includes(task.groupId)
                    const isPageModeOpening = pageModeGroupIds.includes(task.groupId)
                    const isStopping = stoppingJobIds.includes(task.jobId)

                    return (
                      <article key={task.jobId} className="task-list__item">
                        <div className="task-list__heading">
                          <div>
                            <strong>{task.groupName}</strong>
                            <p>{`星球 ID：${task.groupId}`}</p>
                          </div>
                          <StatusPill label="状态" value={statusText} tone={statusTone} />
                        </div>

                        <div className="task-list__meta">
                          <MetaRow label="任务编号" value={task.jobId} />
                          <MetaRow label="当前阶段" value={phaseText} />
                          <MetaRow label="进度" value={progress} />
                          <MetaRow label="成功 / 失败" value={snapshot ? `${snapshot.successful} / ${snapshot.failed}` : '0 / 0'} />
                        </div>

                        <p className={`task-list__error ${latestTaskFailure ? 'task-list__error--warn' : ''}`}>
                          {latestTaskFailure ?? '暂无错误'}
                        </p>

                        <div className="task-list__actions">
                          <button className="button button--ghost" onClick={() => void handleCancelTask(task)} disabled={!snapshot || !['queued', 'running'].includes(snapshot.status) || isStopping}>
                            {isStopping ? '正在停止...' : '停止抓取'}
                          </button>
                          <button className="button button--ghost" onClick={() => void handleRetryTask(task)} disabled={!canRetry || isRetrying}>
                            {isRetrying ? '正在启动...' : '手动重试'}
                          </button>
                          <button className="button button--ghost" onClick={() => void handleOpenPageMode(task.groupId)} disabled={isPageModeOpening}>
                            {isPageModeOpening ? '正在打开...' : '页面兜底'}
                          </button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              </section>

              <section className="task-block">
                <h3>最近结果</h3>
                {latestSnapshot?.results?.length ? (
                  <div className="result-list">
                    {latestSnapshot.results.slice(-8).reverse().map((result) => (
                      <article key={`${result.topicId}-${result.status}`} className="result-row">
                        <div>
                          <strong>{result.title ?? result.topicId}</strong>
                          <p>{result.status === 'success' ? '成功' : '失败'}</p>
                        </div>
                        <span>{result.status === 'success' ? result.filePath ?? result.htmlFilePath ?? '已生成' : result.reason ?? '未知错误'}</span>
                      </article>
                    ))}
                  </div>
                ) : (
                  <EmptyState title="还没有结果" description="同步开始后，这里会显示每条结果和对应的错误。" compact />
                )}
              </section>

              <section className="task-block">
                <h3>最近错误</h3>
                <p className={latestError === '暂无错误' ? 'task-muted' : 'task-error'}>{latestError}</p>
              </section>
            </>
          ) : (
            <EmptyState title="暂无任务" description="点击任意星球的“抓取”或“更新”后，这里会显示所有并发任务的状态。" />
          )}
        </section>
      </main>

      {errorMessage ? <div className="toast">{errorMessage}</div> : null}
    </div>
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

function InfoChip(props: { label: string; value: string; tone: 'good' | 'warn' | 'neutral' }) {
  return (
    <div className={`info-chip info-chip--${props.tone}`}>
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  )
}

function MetaRow(props: { label: string; value: string }) {
  return (
    <div className="meta-row">
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  )
}

function StatCard(props: { label: string; value: string }) {
  return (
    <div className="stat-card">
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  )
}

function EmptyState(props: { title: string; description: string; compact?: boolean }) {
  return (
    <div className={`empty-state ${props.compact ? 'empty-state--compact' : ''}`}>
      <strong>{props.title}</strong>
      <p>{props.description}</p>
    </div>
  )
}

function compareGroupCards(left: GroupStatusCard, right: GroupStatusCard, sort: GroupSort): number {
  if (sort === 'name') {
    return left.name.localeCompare(right.name, 'zh-Hans-CN')
  }

  if (sort === 'recentExport') {
    const rightTime = toSortTime(right.exportedAt ?? right.localLatestTime)
    const leftTime = toSortTime(left.exportedAt ?? left.localLatestTime)
    if (rightTime !== leftTime) {
      return rightTime - leftTime
    }

    return left.name.localeCompare(right.name, 'zh-Hans-CN')
  }

  const leftPriority = getStatePriority(resolveGroupState(left))
  const rightPriority = getStatePriority(resolveGroupState(right))
  if (leftPriority !== rightPriority) {
    return leftPriority - rightPriority
  }

  return left.name.localeCompare(right.name, 'zh-Hans-CN')
}

function flattenGroupCards(response: GroupStatusResponse): GroupStatusCard[] {
  return [...response.joined, ...response.managed]
}

function toSortTime(value?: string): number {
  if (!value) {
    return 0
  }

  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 0 : date.getTime()
}

function resolveGroupState(card: GroupStatusCard): string {
  if (['未下载', '已下载', '可更新', '已最新'].includes(card.state)) {
    return card.state
  }

  if (!card.exportedAt && !card.localLatestTime && (card.localTopicCount ?? 0) === 0) {
    return '未下载'
  }

  if (typeof card.remoteTopicCount === 'number' && card.remoteTopicCount > card.localTopicCount) {
    return '可更新'
  }

  if (card.exportedAt || card.localLatestTime || (card.localTopicCount ?? 0) > 0) {
    return '已下载'
  }

  return '未下载'
}

function getStateTone(state: string): 'good' | 'warn' | 'neutral' {
  if (state === '已最新' || state === '已下载') {
    return 'good'
  }

  if (state === '可更新' || state === '未下载') {
    return 'warn'
  }

  return 'neutral'
}

function getStatePriority(state: string): number {
  if (state === '可更新') {
    return 0
  }

  if (state === '未下载') {
    return 1
  }

  if (state === '已下载') {
    return 2
  }

  return 3
}

function formatCount(value: number | undefined, unknownWhenMissing = false): string {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return unknownWhenMissing ? '未知' : '0'
  }

  return `${value}`
}

function formatDateTime(value?: string): string {
  if (!value) {
    return '暂无'
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return '暂无'
  }

  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function formatRecentSyncTime(authStatus: AuthStatusResponse | null, groupUpdatedAt: string | null, job: JobSnapshot | null | undefined): string {
  const times = [authStatus?.updatedAt, groupUpdatedAt, job?.endedAt, job?.startedAt].filter((value): value is string => Boolean(value))
  if (times.length === 0) {
    return '暂无'
  }

  const latest = times
    .map((value) => new Date(value))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((left, right) => right.getTime() - left.getTime())[0]

  return latest ? formatDateTime(latest.toISOString()) : '暂无'
}

function formatJobStatus(status: JobSnapshot['status'], phase?: JobSnapshot['phase']): string {
  if (status === 'queued') {
    return phase === 'waiting-slot' ? '等待并发槽位' : '排队中'
  }

  if (status === 'running') {
    return formatJobPhase(phase ?? 'downloading')
  }

  if (status === 'cancelled') {
    return '已停止'
  }

  if (status === 'success') {
    return '已完成'
  }

  return '已失败'
}

function getJobTone(status: JobSnapshot['status']): 'good' | 'warn' | 'neutral' {
  if (status === 'success') {
    return 'good'
  }

  if (status === 'failed') {
    return 'warn'
  }

  return 'neutral'
}

function findLatestFailedReason(results: JobSnapshot['results']): string | null {
  const failed = [...results].reverse().find((result) => result.status === 'failed')
  return failed?.reason ?? null
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return error.message || fallback
  }

  if (error instanceof Error) {
    return error.message
  }

  return fallback
}

function isNotFound(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 404
}

function isTrackedTaskGroup(tasks: GroupTaskItem[], groupId: string): boolean {
  return tasks.some((task) => task.groupId === groupId && (!task.job || ['queued', 'running'].includes(task.job.status)))
}

function getActiveTaskForGroup(tasks: GroupTaskItem[], groupId: string): GroupTaskItem | undefined {
  return tasks.find((task) => task.groupId === groupId && (!task.job || ['queued', 'running'].includes(task.job.status)))
}

export default App
