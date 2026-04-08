import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

import type {
  AppSettings,
  AuthSessionResponse,
  AuthStatusResponse,
  GroupStatusCard,
  GroupStatusResponse,
  JobSnapshot,
} from '../shared/contracts'
import {
  cancelJob,
  cancelJobs,
  fetchAppSettings,
  fetchAuthSession,
  fetchAuthStatus,
  fetchGroupCards,
  fetchJobs,
  openFileTarget,
  openGroupPageMode,
  openOutputDirectory,
  saveAppSettings,
  startAuthSession,
  syncGroup,
} from './api'
import { formatAuthSource } from './app-ui'
import { countGroupsByState, getBatchSyncTargets, type GroupBatchMode } from './group-board'
import { buildBatchConfirmMessage, formatJobPhase, resolveSyncMode } from './sync-actions'
import {
  countFinishedTasks,
  countRunningTasks,
  countRunningTaskPhases,
  getPollableJobIds,
  getPrimaryTask,
  getSecondaryTasks,
  getStoppableTasks,
  mergeGroupTaskSnapshot,
  paginateTasks,
  upsertGroupTask,
  type GroupTaskItem,
} from './task-board'

type GroupTab = 'joined' | 'managed'
type GroupSort = 'priority' | 'name' | 'recentExport'
type RefreshGroupCardsOptions = { silent?: boolean }
type PendingAction =
  | 'auth'
  | 'groups'
  | 'output'
  | 'settings'
  | 'batch-pending'
  | 'batch-updatable'
  | 'batch-visible'
  | 'cancel-all'
  | null

const TASKS_PER_PAGE = 3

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
  const [taskPage, setTaskPage] = useState(1)
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const pendingGroupRefreshRef = useRef<number | null>(null)
  const groupRefreshInFlightRef = useRef(false)
  const jobRefreshInFlightRef = useRef(false)
  const lastPollingErrorAtRef = useRef(0)
  const batchLaunchCancelledRef = useRef(false)
  const suppressTerminalRefreshRef = useRef(false)
  const groupTasksRef = useRef<GroupTaskItem[]>([])
  const refreshedTerminalJobIdsRef = useRef<Set<string>>(new Set())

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

  const refreshGroupCards = useCallback(async (options: RefreshGroupCardsOptions = {}) => {
    if (groupRefreshInFlightRef.current) {
      return
    }

    groupRefreshInFlightRef.current = true
    if (!options.silent) {
      setPendingAction('groups')
      setErrorMessage(null)
    }

    try {
      const response = await fetchGroupCards()
      startTransition(() => {
        setGroupCards(flattenGroupCards(response))
        setGroupCardsUpdatedAt(response.updatedAt ?? new Date().toISOString())
      })
    } catch (error) {
      if (!options.silent) {
        setErrorMessage(resolveErrorMessage(error, '加载星球列表失败。'))
      }
    } finally {
      groupRefreshInFlightRef.current = false
      if (!options.silent) {
        setPendingAction(null)
      }
    }
  }, [])

  const queueGroupCardsRefresh = useCallback(() => {
    if (pendingGroupRefreshRef.current !== null) {
      window.clearTimeout(pendingGroupRefreshRef.current)
    }

    pendingGroupRefreshRef.current = window.setTimeout(() => {
      pendingGroupRefreshRef.current = null
      void refreshGroupCards({ silent: true })
    }, 350)
  }, [refreshGroupCards])

  const refreshAuthSession = useCallback(
    async (sessionId: string) => {
      try {
        const session = await fetchAuthSession(sessionId)
        startTransition(() => {
          setAuthSession(session)
        })

        if (session.status === 'success') {
          await Promise.all([refreshAuthStatus(), refreshGroupCards({ silent: true })])
        }
      } catch (error) {
        setErrorMessage(resolveErrorMessage(error, '刷新登录同步状态失败。'))
      }
    },
    [refreshAuthStatus, refreshGroupCards],
  )

  const refreshGroupJobs = useCallback(
    async (jobIds: string[]) => {
      if (jobIds.length === 0 || jobRefreshInFlightRef.current) {
        return
      }

      jobRefreshInFlightRef.current = true

      try {
        const snapshots = await fetchJobs(jobIds)
        const currentTasks = groupTasksRef.current
        const shouldRefreshGroupCards = snapshots.some((snapshot) => {
          if (['queued', 'running'].includes(snapshot.status)) {
            refreshedTerminalJobIdsRef.current.delete(snapshot.jobId)
            return false
          }

          if (!['success', 'failed'].includes(snapshot.status)) {
            refreshedTerminalJobIdsRef.current.add(snapshot.jobId)
            return false
          }

          if (refreshedTerminalJobIdsRef.current.has(snapshot.jobId)) {
            return false
          }

          const previousTask = currentTasks.find((task) => task.jobId === snapshot.jobId)
          const previousStatus = previousTask?.job?.status
          const wasActive = !previousStatus || ['queued', 'running'].includes(previousStatus)

          refreshedTerminalJobIdsRef.current.add(snapshot.jobId)
          return wasActive
        })

        startTransition(() => {
          setGroupTasks((current) =>
            snapshots.reduce((next, snapshot) => mergeGroupTaskSnapshot(next, snapshot.jobId, snapshot), current),
          )
        })

        lastPollingErrorAtRef.current = 0
        if (shouldRefreshGroupCards && !suppressTerminalRefreshRef.current) {
          queueGroupCardsRefresh()
        }
      } catch (error) {
        const now = Date.now()
        if (now - lastPollingErrorAtRef.current > 5000) {
          lastPollingErrorAtRef.current = now
          setErrorMessage(resolveErrorMessage(error, '任务状态刷新暂时中断，正在自动重试。'))
        }
      } finally {
        jobRefreshInFlightRef.current = false
      }
    },
    [],
  )

  const pollableJobIds = useMemo(() => getPollableJobIds(groupTasks), [groupTasks])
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
  const pendingBatchTargets = useMemo(
    () => getBatchSyncTargets(visibleGroupCards, groupTasks, syncingGroupIds, 'pending'),
    [visibleGroupCards, groupTasks, syncingGroupIds],
  )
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
  const primaryTask = useMemo(() => getPrimaryTask(groupTasks), [groupTasks])
  const secondaryTasks = useMemo(() => getSecondaryTasks(groupTasks, primaryTask?.jobId), [groupTasks, primaryTask?.jobId])
  const pagedTasks = useMemo(() => paginateTasks(secondaryTasks, taskPage, TASKS_PER_PAGE), [secondaryTasks, taskPage])
  const stoppableTasks = useMemo(() => getStoppableTasks(groupTasks), [groupTasks])
  const runningTaskCount = useMemo(() => countRunningTasks(groupTasks), [groupTasks])
  const finishedTaskCount = useMemo(() => countFinishedTasks(groupTasks), [groupTasks])
  const groupCardMap = useMemo(() => new Map(groupCards.map((card) => [card.groupId, card])), [groupCards])
  const latestSnapshot = primaryTask?.job ?? null
  const recentSyncText = useMemo(() => formatRecentSyncTime(authStatus, groupCardsUpdatedAt, latestSnapshot), [authStatus, groupCardsUpdatedAt, latestSnapshot])
  const runningPhaseCounts = useMemo(() => countRunningTaskPhases(groupTasks), [groupTasks])
  const taskStatusText =
    runningTaskCount > 0
      ? Object.entries(runningPhaseCounts)
          .filter(([, count]) => (count ?? 0) > 0)
          .map(([phase, count]) => `${formatJobPhase(phase as JobSnapshot['phase'])}：${count}`)
          .join(' / ')
      : latestSnapshot
        ? formatJobStatus(latestSnapshot.status)
        : '等待任务进度'
  const taskStatusTone = runningTaskCount > 0 ? 'neutral' : latestSnapshot ? getJobTone(latestSnapshot.status) : 'neutral'

  useEffect(() => {
    groupTasksRef.current = groupTasks
  }, [groupTasks])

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

    void refreshGroupCards({ silent: true })
  }, [authStatus?.loggedIn, refreshGroupCards])

  useEffect(() => {
    return () => {
      if (pendingGroupRefreshRef.current !== null) {
        window.clearTimeout(pendingGroupRefreshRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const sessionId = authSession?.sessionId
    if (!sessionId || !authSession?.status || !['pending', 'running'].includes(authSession.status)) {
      return undefined
    }

    void refreshAuthSession(sessionId)
    const timer = window.setInterval(() => {
      void refreshAuthSession(sessionId)
    }, 1600)

    return () => window.clearInterval(timer)
  }, [authSession?.sessionId, authSession?.status, refreshAuthSession])

  useEffect(() => {
    if (pollableJobIds.length === 0) {
      if (suppressTerminalRefreshRef.current) {
        suppressTerminalRefreshRef.current = false
        queueGroupCardsRefresh()
      }
      return undefined
    }

    void refreshGroupJobs(pollableJobIds)
    const timer = window.setInterval(() => {
      void refreshGroupJobs(pollableJobIds)
    }, 1600)

    return () => window.clearInterval(timer)
  }, [pollableJobIds, refreshGroupJobs])

  useEffect(() => {
    if (taskPage !== pagedTasks.page) {
      setTaskPage(pagedTasks.page)
    }
  }, [pagedTasks.page, taskPage])

  const handleLoginSync = useCallback(async () => {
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
  }, [])

  const handleOpenOutput = useCallback(async () => {
    setPendingAction('output')
    setErrorMessage(null)

    try {
      await openOutputDirectory()
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '打开导出目录失败。'))
    } finally {
      setPendingAction(null)
    }
  }, [])

  const handleSaveSettings = useCallback(async () => {
    if (!appSettings) {
      return
    }

    setPendingAction('settings')
    setErrorMessage(null)

    try {
      const next = await saveAppSettings(appSettings)
      startTransition(() => {
        setAppSettings(next)
      })
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '保存应用设置失败。'))
    } finally {
      setPendingAction(null)
    }
  }, [appSettings])

  const startGroupSync = useCallback(
    async (card: GroupStatusCard, options: { suppressErrorToast?: boolean } = {}) => {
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

        if (batchLaunchCancelledRef.current) {
          const snapshot = await cancelJob(response.jobId)
          const nextTask: GroupTaskItem = {
            groupId: card.groupId,
            groupName: card.name,
            jobId: response.jobId,
            job: snapshot,
            createdAt: new Date().toISOString(),
          }
          startTransition(() => {
            setGroupTasks((current) => upsertGroupTask(current, nextTask))
          })
          return nextTask
        }

        const nextTask: GroupTaskItem = {
          groupId: card.groupId,
          groupName: card.name,
          jobId: response.jobId,
          job: null,
          createdAt: new Date().toISOString(),
        }

        startTransition(() => {
          setGroupTasks((current) => upsertGroupTask(current, nextTask))
        })

        return nextTask
      } catch (error) {
        if (!options.suppressErrorToast) {
          setErrorMessage(resolveErrorMessage(error, '启动星球抓取失败。'))
        }
        throw error
      } finally {
        setSyncingGroupIds((current) => current.filter((groupId) => groupId !== card.groupId))
      }
    },
    [],
  )

  const handleSyncGroup = useCallback(
    async (card: GroupStatusCard) => {
      batchLaunchCancelledRef.current = false
      try {
        await startGroupSync(card)
      } catch {
        // 错误文案由 startGroupSync 负责展示
      }
    },
    [startGroupSync],
  )

  const handleSyncBatch = useCallback(
    async (cards: GroupStatusCard[], mode: GroupBatchMode) => {
      if (cards.length === 0) {
        return
      }

      if (!window.confirm(buildBatchConfirmMessage(mode, cards.length))) {
        return
      }

      batchLaunchCancelledRef.current = false
      setPendingAction(mode === 'pending' ? 'batch-pending' : mode === 'updatable' ? 'batch-updatable' : 'batch-visible')
      setErrorMessage(null)

      let failedCount = 0
      for (const card of cards) {
        if (batchLaunchCancelledRef.current) {
          break
        }

        try {
          await startGroupSync(card, { suppressErrorToast: true })
        } catch {
          failedCount += 1
        }
      }

      if (failedCount > 0) {
        setErrorMessage(`批量任务已启动 ${cards.length - failedCount} 个星球，${failedCount} 个启动失败。`)
      }

      setPendingAction(null)
    },
    [startGroupSync],
  )

  const handleCancelTask = useCallback(
    async (task: GroupTaskItem) => {
      setStoppingJobIds((current) => (current.includes(task.jobId) ? current : [...current, task.jobId]))
      setErrorMessage(null)

      try {
        const snapshot = await cancelJob(task.jobId)
        startTransition(() => {
          setGroupTasks((current) => mergeGroupTaskSnapshot(current, task.jobId, snapshot))
        })
      } catch (error) {
        setErrorMessage(resolveErrorMessage(error, '停止抓取失败。'))
      } finally {
        setStoppingJobIds((current) => current.filter((jobId) => jobId !== task.jobId))
      }
    },
    [],
  )

  const handleCancelAllTasks = useCallback(async () => {
    const currentStoppableTasks = getStoppableTasks(groupTasks)
    if (currentStoppableTasks.length === 0) {
      return
    }

    if (!window.confirm(`即将停止 ${currentStoppableTasks.length} 个进行中或排队中的任务，确认继续吗？`)) {
      return
    }

    batchLaunchCancelledRef.current = true
    suppressTerminalRefreshRef.current = true
    if (pendingGroupRefreshRef.current !== null) {
      window.clearTimeout(pendingGroupRefreshRef.current)
      pendingGroupRefreshRef.current = null
    }

    setPendingAction('cancel-all')
    setErrorMessage(null)

    try {
      const snapshots = await cancelJobs(currentStoppableTasks.map((task) => task.jobId))
      startTransition(() => {
        setGroupTasks((current) =>
          snapshots.reduce((next, snapshot) => mergeGroupTaskSnapshot(next, snapshot.jobId, snapshot), current),
        )
      })
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '全部停止失败。'))
    } finally {
      setPendingAction(null)
    }
  }, [groupTasks])

  const handleOpenLocalHome = useCallback(async (card: GroupStatusCard) => {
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
  }, [])

  const handleOpenPageMode = useCallback(async (groupId: string) => {
    setPageModeGroupIds((current) => (current.includes(groupId) ? current : [...current, groupId]))
    setErrorMessage(null)

    try {
      await openGroupPageMode(groupId)
    } catch (error) {
      setErrorMessage(resolveErrorMessage(error, '打开页面兜底模式失败。'))
    } finally {
      setPageModeGroupIds((current) => current.filter((item) => item !== groupId))
    }
  }, [])

  const handleRetryTask = useCallback(
    async (task: GroupTaskItem) => {
      const card = groupCardMap.get(task.groupId)
      const fallbackCard: GroupStatusCard = card ?? {
        groupId: task.groupId,
        name: task.groupName,
        description: '',
        membership: activeTab,
        localTopicCount: 0,
        state: '未下载',
      }

      await handleSyncGroup(fallbackCard)
    },
    [activeTab, groupCardMap, handleSyncGroup],
  )

  return (
    <div className="console-shell">
      <header className="hero-banner">
        <div className="hero-banner__copy">
          <p className="eyebrow">知识星球自动化控制台</p>
          <h1>星球同步控制台</h1>
          <p className="hero-banner__lead">登录同步、星球列表和抓取任务在同一屏查看。先登录，再选星球，然后一键抓取或更新本地导出。</p>
          <div className="hero-banner__status-row">
            <InfoChip label="登录状态" value={authStatus?.loggedIn ? '已登录' : '未登录'} tone={authStatus?.loggedIn ? 'good' : 'warn'} />
            <InfoChip label="最近同步时间" value={recentSyncText} tone="neutral" />
            <InfoChip label="星球数量" value={`${groupCards.length}`} tone="neutral" />
          </div>
          <p className="hero-banner__subtle">{authStatus?.source ? `同步来源：${formatAuthSource(authStatus.source)}` : '先完成登录同步，再刷新星球列表。'}</p>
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

      {errorMessage ? <div className="error-banner">{errorMessage}</div> : null}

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
                <input type="search" value={groupSearch} onChange={(event) => setGroupSearch(event.target.value)} placeholder="输入星球名称、简介或星球 ID" />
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
              <button className="button button--ghost" onClick={() => void refreshGroupCards()} disabled={pendingAction === 'groups'}>
                {pendingAction === 'groups' ? '正在刷新...' : '刷新状态'}
              </button>
              <button className="button button--ghost" onClick={() => void handleSyncBatch(pendingBatchTargets, 'pending')} disabled={pendingAction === 'batch-pending' || pendingBatchTargets.length === 0}>
                {pendingAction === 'batch-pending' ? '正在启动...' : `抓取未下载（${pendingBatchTargets.length}）`}
              </button>
              <button className="button button--ghost" onClick={() => void handleSyncBatch(updatableBatchTargets, 'updatable')} disabled={pendingAction === 'batch-updatable' || updatableBatchTargets.length === 0}>
                {pendingAction === 'batch-updatable' ? '正在启动...' : `抓取更新（${updatableBatchTargets.length}）`}
              </button>
              <button className="button" onClick={() => void handleSyncBatch(visibleBatchTargets, 'visible')} disabled={pendingAction === 'batch-visible' || visibleBatchTargets.length === 0}>
                {pendingAction === 'batch-visible' ? '正在启动...' : `抓取当前列表（${visibleBatchTargets.length}）`}
              </button>
            </div>
          </div>

          <div className="tabs">
            <button type="button" className={`tab ${activeTab === 'joined' ? 'tab--active' : ''}`} onClick={() => setActiveTab('joined')}>
              我加入的星球
              <span>{joinedCount}</span>
            </button>
            <button type="button" className={`tab ${activeTab === 'managed' ? 'tab--active' : ''}`} onClick={() => setActiveTab('managed')}>
              我创建或管理的星球
              <span>{managedCount}</span>
            </button>
          </div>

          {visibleGroupCards.length === 0 ? (
            <div className="empty-state">
              <strong>没有找到星球</strong>
              <p>尝试换个关键词，或者刷新一次星球列表。</p>
            </div>
          ) : (
            <div className="card-grid">
              {visibleGroupCards.map((card) => {
                const isSyncing = syncingGroupIds.includes(card.groupId)
                const isOpening = openingGroupIds.includes(card.groupId)
                const isPageModeOpening = pageModeGroupIds.includes(card.groupId)
                const isBusy = isSyncing || groupTasks.some((task) => task.groupId === card.groupId && (!task.job || ['queued', 'running'].includes(task.job.status)))
                const actionLabel = card.state === '未下载' ? '抓取' : card.state === '可更新' ? '更新' : '重新同步'
                const statusTone = card.state === '已最新' ? 'good' : card.state === '可更新' ? 'warn' : 'neutral'

                return (
                  <article key={card.groupId} className="group-card">
                    <div className="group-card__top">
                      <div>
                        <h3>{card.name}</h3>
                        <p>{card.description || '暂无简介'}</p>
                      </div>
                      <InfoChip label="状态" value={card.state} tone={statusTone} />
                    </div>

                    <dl className="meta-grid">
                      <MetaRow label="星球 ID" value={card.groupId} />
                      <MetaRow label="本地帖子数" value={formatCount(card.localTopicCount)} />
                      <MetaRow label="线上帖子数" value={card.remoteTopicCount ? formatCount(card.remoteTopicCount) : '未知'} />
                      <MetaRow label="上次导出时间" value={card.exportedAt ? formatDateTime(card.exportedAt) ?? card.exportedAt : '暂无'} />
                    </dl>

                    <div className="group-card__actions">
                      <button className="button" onClick={() => void handleSyncGroup(card)} disabled={isBusy}>
                        {isBusy ? '抓取中...' : actionLabel}
                      </button>
                      <button className="button button--ghost" onClick={() => void handleOpenLocalHome(card)} disabled={!card.localHomePath || isOpening}>
                        {isOpening ? '正在打开...' : '打开本地主页'}
                      </button>
                      <button className="button button--ghost" onClick={() => void handleOpenPageMode(card.groupId)} disabled={isPageModeOpening}>
                        {isPageModeOpening ? '正在打开...' : '页面兜底'}
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
        <aside className="panel panel--task">
          <div className="settings-card">
            <div className="panel__header">
              <div>
                <p className="panel__kicker">应用设置</p>
                <h2>桌面版预留配置</h2>
              </div>
              <button className="button" onClick={() => void handleSaveSettings()} disabled={pendingAction === 'settings' || !appSettings}>
                {pendingAction === 'settings' ? '正在保存...' : '保存设置'}
              </button>
            </div>

            {appSettings ? (
              <div className="settings-grid">
                <label className="field field--checkbox">
                  <span>保留登录状态</span>
                  <input type="checkbox" checked={appSettings.preserveLogin} onChange={(event) => setAppSettings((current) => (current ? { ...current, preserveLogin: event.target.checked } : current))} />
                </label>
                <label className="field">
                  <span>并发抓取数</span>
                  <input type="number" min={1} max={6} value={appSettings.maxConcurrentGroups} onChange={(event) => setAppSettings((current) => (current ? { ...current, maxConcurrentGroups: Number(event.target.value || current.maxConcurrentGroups) } : current))} />
                </label>
                <label className="field">
                  <span>自动重试次数</span>
                  <input type="number" min={0} max={5} value={appSettings.autoRetryCount} onChange={(event) => setAppSettings((current) => (current ? { ...current, autoRetryCount: Number(event.target.value || current.autoRetryCount) } : current))} />
                </label>
                <label className="field field--full">
                  <span>Markdown 导出目录</span>
                  <input type="text" value={appSettings.markdownOutputDir} onChange={(event) => setAppSettings((current) => (current ? { ...current, markdownOutputDir: event.target.value } : current))} />
                </label>
                <label className="field field--full">
                  <span>HTML 导出目录</span>
                  <input type="text" value={appSettings.htmlOutputDir} onChange={(event) => setAppSettings((current) => (current ? { ...current, htmlOutputDir: event.target.value } : current))} />
                </label>
              </div>
            ) : (
              <div className="empty-state">
                <strong>尚未加载应用设置</strong>
                <p>稍后会自动重试，也可以刷新页面后再次打开。</p>
              </div>
            )}
          </div>

          <div className="panel__header">
            <div>
              <p className="panel__kicker">任务区</p>
              <h2>当前抓取任务</h2>
            </div>
            <div className="panel__header-actions">
              <InfoChip label="任务状态" value={taskStatusText} tone={taskStatusTone} />
              <button className="button button--ghost" onClick={() => void handleCancelAllTasks()} disabled={pendingAction === 'cancel-all' || stoppableTasks.length === 0}>
                {pendingAction === 'cancel-all' ? '正在停止...' : '全部停止'}
              </button>
            </div>
          </div>

          <div className="task-panel">
            {primaryTask ? (
                <article className="task-summary">
                  <div className="task-summary__header">
                    <div>
                      <p className="panel__kicker">最近任务</p>
                      <h3>{primaryTask.groupName}</h3>
                      <p>星球 ID：{primaryTask.groupId}｜任务编号：{primaryTask.jobId}</p>
                    </div>
                    <InfoChip label="状态" value={primaryTask.job ? formatJobStatus(primaryTask.job.status) : '等待开始'} tone={primaryTask.job ? getJobTone(primaryTask.job.status) : 'neutral'} />
                  </div>
                  <div className="task-summary__stats">
                    <InfoChip label="进行中" value={`${runningTaskCount}`} tone={runningTaskCount > 0 ? 'warn' : 'neutral'} />
                    <InfoChip label="已完成" value={`${finishedTaskCount}`} tone="good" />
                    <InfoChip label="累计任务" value={`${groupTasks.length}`} tone="neutral" />
                  </div>
                  <div className="progress-bar" aria-hidden="true">
                    <span style={{ width: `${primaryTask.job ? Math.round((primaryTask.job.completed / Math.max(primaryTask.job.total, 1)) * 100) : 0}%` }} />
                  </div>
                  <dl className="task-summary__details">
                    <MetaRow label="开始时间" value={primaryTask.job?.startedAt ? formatDateTime(primaryTask.job.startedAt) ?? primaryTask.job.startedAt : formatDateTime(primaryTask.createdAt) ?? primaryTask.createdAt} />
                    <MetaRow label="结束时间" value={primaryTask.job?.endedAt ? formatDateTime(primaryTask.job.endedAt) ?? primaryTask.job.endedAt : '暂无'} />
                    <MetaRow label="当前阶段" value={primaryTask.job ? formatJobPhase(primaryTask.job.phase) : '等待开始'} />
                    <MetaRow label="进度" value={primaryTask.job ? formatJobProgress(primaryTask.job) : '0/0'} />
                    <MetaRow label="成功 / 失败" value={primaryTask.job ? `${primaryTask.job.successful}/${primaryTask.job.failed}` : '0/0'} />
                    <MetaRow label="最近错误" value={findLatestError(primaryTask.job)} />
                  </dl>
                  <div className="task-summary__actions">
                    <button className="button button--ghost" onClick={() => void handleCancelTask(primaryTask)} disabled={stoppingJobIds.includes(primaryTask.jobId) || !isTaskActive(primaryTask)}>
                      {stoppingJobIds.includes(primaryTask.jobId) ? '正在停止...' : '停止抓取'}
                    </button>
                    <button className="button button--ghost" onClick={() => void handleRetryTask(primaryTask)} disabled={!primaryTask.job || !['failed', 'cancelled'].includes(primaryTask.job.status)}>
                      手动重试
                    </button>
                    <button className="button button--ghost" onClick={() => void handleOpenPageMode(primaryTask.groupId)} disabled={pageModeGroupIds.includes(primaryTask.groupId)}>
                      {pageModeGroupIds.includes(primaryTask.groupId) ? '正在打开...' : '页面兜底'}
                    </button>
                  </div>
                </article>
            ) : null}

            {groupTasks.length > 0 ? (
                <div className="task-list">
                  <div className="task-list__header">
                    <span>{`第 ${pagedTasks.page} / ${pagedTasks.totalPages} 页`}</span>
                    {pagedTasks.totalPages > 1 ? (
                      <div className="task-list__pagination">
                        <button className="button button--ghost" onClick={() => setTaskPage((current) => Math.max(1, current - 1))} disabled={pagedTasks.page <= 1}>上一页</button>
                        <button className="button button--ghost" onClick={() => setTaskPage((current) => Math.min(pagedTasks.totalPages, current + 1))} disabled={pagedTasks.page >= pagedTasks.totalPages}>下一页</button>
                      </div>
                    ) : null}
                  </div>
                  <div className="task-list__body">
                    {pagedTasks.items.length === 0 ? (
                      <div className="empty-state empty-state--compact">
                        <strong>暂无其他任务</strong>
                        <p>开始抓取后，这里会显示已完成、已停止或等待中的其他任务。</p>
                      </div>
                    ) : (
                      pagedTasks.items.map((task) => {
                        const job = task.job
                        const isStopping = stoppingJobIds.includes(task.jobId)
                        const isActive = isTaskActive(task)
                        const isPageModeOpening = pageModeGroupIds.includes(task.groupId)

                        return (
                          <article key={task.jobId} className="task-row">
                            <div className="task-row__main">
                              <div className="task-row__title">
                                <strong>{task.groupName}</strong>
                                <span>星球 ID：{task.groupId}</span>
                              </div>
                              <div className="task-row__meta">
                                <span>任务编号：{task.jobId}</span>
                                <span>状态：{job ? formatJobStatusWithPhase(job) : '等待开始'}</span>
                                <span>进度：{job ? formatJobProgress(job) : '0/0'}</span>
                              </div>
                            </div>
                            <div className="task-row__actions">
                              <button className="button button--ghost" onClick={() => void handleCancelTask(task)} disabled={isStopping || !isActive}>{isStopping ? '正在停止...' : '停止抓取'}</button>
                              <button className="button button--ghost" onClick={() => void handleRetryTask(task)} disabled={!job || !['failed', 'cancelled'].includes(job.status)}>手动重试</button>
                              <button className="button button--ghost" onClick={() => void handleOpenPageMode(task.groupId)} disabled={isPageModeOpening}>{isPageModeOpening ? '正在打开...' : '页面兜底'}</button>
                            </div>
                          </article>
                        )
                      })
                    )}
                  </div>
                </div>
            ) : (
              <div className="empty-state">
                <strong>暂无任务</strong>
                <p>点击任意星球的“抓取”“更新”，这里会显示任务进度和最近结果。</p>
              </div>
            )}
          </div>
        </aside>
      </main>
    </div>
  )
}

function flattenGroupCards(response: GroupStatusResponse): GroupStatusCard[] {
  return [
    ...response.joined.map((card) => ({ ...card, membership: 'joined' as const })),
    ...response.managed.map((card) => ({ ...card, membership: 'managed' as const })),
  ]
}

function compareGroupCards(left: GroupStatusCard, right: GroupStatusCard, sort: GroupSort): number {
  if (sort === 'name') {
    return left.name.localeCompare(right.name, 'zh-CN')
  }

  if (sort === 'recentExport') {
    return compareDateTime(right.exportedAt, left.exportedAt) || left.name.localeCompare(right.name, 'zh-CN')
  }

  return compareStatePriority(left.state, right.state) || compareDateTime(right.exportedAt, left.exportedAt) || left.name.localeCompare(right.name, 'zh-CN')
}

function compareStatePriority(left: GroupStatusCard['state'], right: GroupStatusCard['state']): number {
  const priority: Record<GroupStatusCard['state'], number> = {
    未下载: 0,
    可更新: 1,
    已下载: 2,
    已最新: 3,
  }
  return priority[left] - priority[right]
}

function compareDateTime(left?: string, right?: string): number {
  const leftValue = left ? Date.parse(left) : Number.NEGATIVE_INFINITY
  const rightValue = right ? Date.parse(right) : Number.NEGATIVE_INFINITY
  return leftValue - rightValue
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message
  }

  return fallback
}

function formatRecentSyncTime(authStatus: AuthStatusResponse | null, groupCardsUpdatedAt: string | null, latestSnapshot: JobSnapshot | null): string {
  return formatDateTime(latestSnapshot?.endedAt) ?? formatDateTime(groupCardsUpdatedAt) ?? formatDateTime(authStatus?.updatedAt) ?? '暂无'
}

function formatDateTime(value?: string | null): string | null {
  if (!value) {
    return null
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }

  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

function formatCount(value: number): string {
  return value > 99999 ? '99999+' : `${value}`
}

function formatJobProgress(job: JobSnapshot): string {
  if (job.phase === 'fetching-topics' && job.total === 0) {
    const pages = job.discoveredPages ?? 0
    const topics = job.discoveredTopics ?? 0
    if (pages > 0 || topics > 0) {
      return `已扫描 ${pages} 页，已发现 ${topics} 篇`
    }
  }

  return `${job.completed}/${job.total}`
}

function formatJobStatus(status: JobSnapshot['status']): string {
  switch (status) {
    case 'success':
      return '已完成'
    case 'failed':
      return '已失败'
    case 'cancelled':
      return '已停止'
    case 'running':
      return '进行中'
    case 'queued':
      return '等待开始'
    default:
      return '处理中'
  }
}

function formatJobStatusWithPhase(job: JobSnapshot): string {
  const status = formatJobStatus(job.status)
  if (!['queued', 'running'].includes(job.status)) {
    return status
  }

  return `${status}（${formatJobPhase(job.phase)}）`
}

function getJobTone(status: JobSnapshot['status']): 'good' | 'warn' | 'danger' | 'neutral' {
  switch (status) {
    case 'success':
      return 'good'
    case 'failed':
      return 'danger'
    case 'cancelled':
      return 'warn'
    default:
      return 'neutral'
  }
}

function findLatestError(job: JobSnapshot | null): string {
  if (!job) {
    return '暂无'
  }

  if (job.error) {
    return job.error
  }

  const failedResult = [...job.results].reverse().find((result) => result.reason)
  return failedResult?.reason ?? '暂无错误'
}

function isTaskActive(task: GroupTaskItem): boolean {
  return !task.job || ['queued', 'running'].includes(task.job.status)
}

function InfoChip(props: { label: string; value: string; tone: 'good' | 'warn' | 'danger' | 'neutral' }) {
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

export default App
