import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  ClipboardPaste,
  FileJson,
  FileSpreadsheet,
  FileUp,
  ListTree,
  ScanSearch,
  Search,
  ShieldCheck,
  Upload,
  X
} from 'lucide-react'
import type {
  HistoricalCandidateDetail as CandidateDetail,
  HistoricalCandidateSummary,
  HistoricalError,
  HistoricalImportPreview,
  HistoricalRunView,
  HistoricalSearchKeyStatus,
  HistoricalSourceView
} from '@shared/historical'
import { isHistoricalError } from '@shared/historical'
import { Badge, Button, Input, Spinner } from '@/components/ui/primitives'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { HistoricalSourceList } from './HistoricalSourceList'
import { HistoricalCandidateList } from './HistoricalCandidateList'
import { HistoricalCandidateDetail } from './HistoricalCandidateDetail'
import {
  ERROR_KEY,
  EVIDENCE_TYPE_KEY,
  IMPORT_ERROR_KEY,
  RUN_STATUS_KEY,
  RUN_STATUS_TONE,
  SOURCE_NAME_KEY
} from './historical-labels'

/**
 * 历史公开内容发现：独立弹窗，不重排主界面。
 *
 * 信息层级刻意区分：发现（候选）→ 核验（归属/可访问性）→ 许可 →
 * 已保存并校验。只有最后一种才显示为已归档；任何一步缺失都不提供
 * 下载入口。
 *
 * 布局采用“目标与来源 → 导入/查询 → 结果”的渐进披露，底部合规说明
 * 折叠收纳；所有网络与文件操作仍在主进程完成。
 */

type BusyAction =
  | 'discover'
  | 'cancel'
  | 'importFile'
  | 'importText'
  | 'commit'
  | 'inspect'
  | 'enqueue'
  | 'exportJson'
  | 'exportCsv'
  | 'key'
  | null

function Stat({
  label,
  value,
  tone = 'default'
}: {
  label: string
  value: number
  tone?: 'default' | 'success' | 'warning' | 'danger'
}) {
  const toneClass =
    tone === 'success'
      ? 'text-emerald-700 dark:text-emerald-300'
      : tone === 'warning'
        ? 'text-amber-700 dark:text-amber-300'
        : tone === 'danger'
          ? 'text-rose-700 dark:text-rose-300'
          : 'text-app'
  return (
    <div className="rounded-lg bg-app-subtle px-3 py-2">
      <div className={cn('text-base font-semibold tabular-nums', toneClass)}>{value}</div>
      <div className="mt-0.5 text-[11px] leading-tight text-subtle">{label}</div>
    </div>
  )
}

export function HistoricalDiscoveryDialog({
  open,
  onClose,
  defaultUsername,
  onOpenHistory
}: {
  open: boolean
  onClose: () => void
  defaultUsername?: string
  /** 保存成功后跳到下载历史：历史归档与图库分开，但必须能被找到 */
  onOpenHistory: () => void
}) {
  const { t } = useI18n()
  const [username, setUsername] = useState(defaultUsername ?? '')
  const [sources, setSources] = useState<HistoricalSourceView[]>([])
  // 不在来源列表加载前写死 wayback：它可能被来源策略禁用/未配置，
  // 会让主按钮一直禁用且没有解释。加载后只选第一个真正可用的来源。
  const [selectedSources, setSelectedSources] = useState<Set<string>>(new Set())
  const [keyStatus, setKeyStatus] = useState<HistoricalSearchKeyStatus | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [preview, setPreview] = useState<HistoricalImportPreview | null>(null)
  const [run, setRun] = useState<HistoricalRunView | null>(null)
  const [candidates, setCandidates] = useState<HistoricalCandidateSummary[]>([])
  const [candidatesLoading, setCandidatesLoading] = useState(false)
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null)
  const [detail, setDetail] = useState<CandidateDetail | null>(null)
  const [selectedAssets, setSelectedAssets] = useState<Set<string>>(new Set())
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [error, setError] = useState<string | null>(null)

  const busy = busyAction !== null
  const runActive = run?.status === 'RUNNING' || run?.status === 'PENDING'

  const describeError = useCallback(
    (e: HistoricalError): string => {
      const key = ERROR_KEY[e.code]
      return key ? t(key) : e.message
    },
    [t]
  )

  /** 运行摘要里的 `source:CODE` 逐项本地化；未知格式不外泄技术文本 */
  const describeRunError = useCallback(
    (summaryText: string): string => {
      if (summaryText === 'interrupted') return t('historical.run.interrupted')
      if (!/:HI_/.test(summaryText)) return t('historical.errors.sourceFailed')
      return summaryText
        .split(',')
        .map((part) => {
          const [id, code] = part.trim().split(':')
          const nameKey = SOURCE_NAME_KEY[id]
          const errKey = ERROR_KEY[code as keyof typeof ERROR_KEY]
          return `${nameKey ? t(nameKey) : id}: ${errKey ? t(errKey) : code}`
        })
        .join(' · ')
    },
    [t]
  )

  const refreshSources = useCallback(async () => {
    try {
      const [list, ks] = await Promise.all([
        window.instadown.historical.listSources(),
        window.instadown.historical.getSearchKeyStatus()
      ])
      setSources(list)
      setKeyStatus(ks)
    } catch {
      setError(t('historical.errors.sourceFailed'))
    }
  }, [t])

  const loadCandidates = useCallback(
    async (runId: string) => {
      setCandidatesLoading(true)
      try {
        const res = await window.instadown.historical.listCandidates({ runId, limit: 200 })
        if (isHistoricalError(res)) {
          setError(describeError(res.error))
          return
        }
        setCandidates(res.items)
      } catch {
        setError(t('historical.errors.sourceFailed'))
      } finally {
        setCandidatesLoading(false)
      }
    },
    [describeError, t]
  )

  const refreshDetail = useCallback(
    async (candidateId: string): Promise<void> => {
      try {
        const res = await window.instadown.historical.getCandidate(candidateId)
        if (isHistoricalError(res)) {
          setError(describeError(res.error))
          return
        }
        if (res) setDetail(res)
      } catch {
        setError(t('historical.errors.sourceFailed'))
      }
    },
    [describeError, t]
  )

  /** 已入队任务：任务事件可能在详情刷新之前到达，用 ref 记录任务 ID */
  const trackedTaskIds = useRef<Set<string>>(new Set())
  const detailIdRef = useRef<string | null>(null)

  // 打开时重置本次会话的界面状态（数据库记录仍保留），并刷新来源状态
  useEffect(() => {
    if (!open) return
    setUsername(defaultUsername ?? '')
    setSelectedSources(new Set())
    setRun(null)
    setCandidates([])
    setSelectedCandidateId(null)
    setDetail(null)
    setSelectedAssets(new Set())
    setPreview(null)
    setPasteOpen(false)
    setPasteText('')
    setKeyInput('')
    setBusyAction(null)
    setError(null)
    trackedTaskIds.current.clear()
    void refreshSources()
  }, [open, defaultUsername, refreshSources])

  // 来源列表加载后自动选中第一个真正可用的在线来源；用户手动选择在刷新时保留。
  useEffect(() => {
    if (!open || sources.length === 0) return
    setSelectedSources((prev) => {
      const valid = [...prev].filter((id) =>
        sources.some((s) => s.id === id && s.enabled && s.configured)
      )
      if (valid.length > 0) {
        return valid.length === prev.size ? prev : new Set(valid)
      }
      const fallback = ['wayback', 'brave-search']
        .map((id) => sources.find((s) => s.id === id && s.enabled && s.configured))
        .find((s): s is HistoricalSourceView => !!s)
      return fallback ? new Set([fallback.id]) : new Set()
    })
  }, [open, sources])

  // 运行中轮询；结束后加载候选
  useEffect(() => {
    if (!open || !run) return
    if (run.status !== 'PENDING' && run.status !== 'RUNNING') return
    const timer = setInterval(() => {
      void window.instadown.historical
        .getRun(run.id)
        .then((res) => {
          if (isHistoricalError(res)) {
            setError(describeError(res.error))
            return
          }
          if (!res) return
          setRun(res)
          if (res.status !== 'PENDING' && res.status !== 'RUNNING') {
            void loadCandidates(res.id)
          }
        })
        .catch(() => setError(t('historical.errors.sourceFailed')))
    }, 1000)
    return () => clearInterval(timer)
  }, [open, run, describeError, loadCandidates, t])

  // 选中候选时加载详情
  useEffect(() => {
    if (!selectedCandidateId) {
      setDetail(null)
      setSelectedAssets(new Set())
      return
    }
    let cancelled = false
    void window.instadown.historical
      .getCandidate(selectedCandidateId)
      .then((res) => {
        if (cancelled) return
        if (isHistoricalError(res)) {
          setError(describeError(res.error))
          return
        }
        setDetail(res)
        setSelectedAssets(new Set())
      })
      .catch(() => setError(t('historical.errors.sourceFailed')))
    return () => {
      cancelled = true
    }
  }, [selectedCandidateId, describeError, t])

  // 跟踪当前详情与已入队任务：任务完成后重新拉取，展示 SHA-256/本地路径。
  useEffect(() => {
    detailIdRef.current = detail?.id ?? null
  }, [detail])

  useEffect(() => {
    if (!detail) return
    for (const asset of detail.assets) {
      if (asset.taskId) trackedTaskIds.current.add(asset.taskId)
    }
  }, [detail])

  const runId = run?.id ?? null
  useEffect(() => {
    if (!open) return
    const off = window.instadown.onTaskEvent((ev) => {
      if (ev.kind !== 'status' || !ev.id || !trackedTaskIds.current.has(ev.id)) return
      if (ev.status !== 'SUCCESS' && ev.status !== 'FAILED' && ev.status !== 'CANCELED') return
      const candidateId = detailIdRef.current
      if (candidateId) void refreshDetail(candidateId)
      if (runId) void loadCandidates(runId)
    })
    return off
  }, [open, refreshDetail, loadCandidates, runId])

  // 主进程在 SUCCESS 事件之后才异步计算 SHA-256 并写入 downloaded_verified；
  // 事件到达时详情可能仍是 queued。下载期间低频轮询，直到状态离开 queued。
  const hasQueuedAssets = detail?.assets.some((a) => a.assetStatus === 'queued') ?? false
  const detailId = detail?.id ?? null
  useEffect(() => {
    if (!open || !detailId || !hasQueuedAssets) return
    const timer = setInterval(() => void refreshDetail(detailId), 1200)
    return () => clearInterval(timer)
  }, [open, detailId, hasQueuedAssets, refreshDetail])

  const validSourceIds = useMemo(
    () =>
      [...selectedSources].filter((id) =>
        sources.some((s) => s.id === id && s.enabled && s.configured)
      ),
    [selectedSources, sources]
  )

  /** 是否有任何可勾选的在线来源；没有时提示改用导入/粘贴 */
  const hasOnlineSource = useMemo(
    () =>
      sources.some(
        (s) =>
          (s.id === 'wayback' || s.id === 'brave-search') && s.enabled && s.configured
      ),
    [sources]
  )

  const downloadedCount =
    detail?.assets.filter((a) => a.assetStatus === 'downloaded_verified').length ?? 0
  const currentStep = downloadedCount > 0 ? 2 : detail ? 2 : run ? 1 : 0

  const summary = useMemo(
    () => ({
      verified: candidates.filter((c) => c.identityStatus === 'verified_official_post').length,
      fan: candidates.filter((c) => c.identityStatus === 'fan_archive_reference').length,
      review: candidates.filter(
        (c) =>
          c.identityStatus === 'probable_official_post' ||
          c.identityStatus === 'unverified_candidate' ||
          c.identityStatus === 'conflicted'
      ).length,
      saveable: candidates.reduce((n, c) => n + c.downloadableAssetCount, 0)
    }),
    [candidates]
  )

  const withBusy = async (action: BusyAction, fn: () => Promise<void>): Promise<void> => {
    setBusyAction(action)
    setError(null)
    try {
      await fn()
    } catch {
      setError(t('historical.errors.sourceFailed'))
    } finally {
      setBusyAction(null)
    }
  }

  const handleDiscover = (): Promise<void> =>
    withBusy('discover', async () => {
      const target = username.trim()
      if (!target || validSourceIds.length === 0) {
        setError(t('historical.errors.invalid'))
        return
      }
      const res = await window.instadown.historical.startRun({
        username: target,
        sources: validSourceIds,
        limit: 100
      })
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setRun(res)
      setCandidates([])
      setSelectedCandidateId(null)
      setDetail(null)
    })

  const handleCancel = (): Promise<void> =>
    withBusy('cancel', async () => {
      if (!run) return
      const res = await window.instadown.historical.cancelRun(run.id)
      if (isHistoricalError(res)) setError(describeError(res.error))
    })

  const handleImportFile = (): Promise<void> =>
    withBusy('importFile', async () => {
      const res = await window.instadown.historical.importFile({ username })
      if (res === null) return
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setPreview(res)
    })

  const handleImportText = (): Promise<void> =>
    withBusy('importText', async () => {
      if (!pasteText.trim()) return
      const res = await window.instadown.historical.importText({
        text: pasteText,
        username,
        fileName: 'pasted-text'
      })
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setPreview(res)
      setPasteOpen(false)
    })

  const handleCommitImport = (): Promise<void> =>
    withBusy('commit', async () => {
      if (!preview) return
      const res = await window.instadown.historical.commitImport(preview.token)
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setPreview(null)
      setRun(res.run)
      setCandidates([])
      setSelectedCandidateId(null)
      setDetail(null)
      toast.success(t('historical.toast.imported', { n: res.imported }))
      void loadCandidates(res.run.id)
    })

  const handleInspect = (): Promise<void> =>
    withBusy('inspect', async () => {
      if (!detail) return
      const res = await window.instadown.historical.inspectCandidate(detail.id)
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setDetail(res)
      setSelectedAssets(new Set())
      toast.success(t('historical.toast.inspected'))
      if (run) void loadCandidates(run.id)
    })

  const handleEnqueue = (): Promise<void> =>
    withBusy('enqueue', async () => {
      if (!detail || selectedAssets.size === 0) return
      const res = await window.instadown.historical.enqueueAssets([...selectedAssets])
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      for (const taskId of res.taskIds) trackedTaskIds.current.add(taskId)
      if (res.taskIds.length > 0) {
        toast.success(t('historical.toast.enqueued', { n: res.taskIds.length }))
      }
      if (res.rejected.length > 0) {
        setError(t('historical.errors.assetNotDownloadable'))
      }
      await refreshDetail(detail.id)
      setSelectedAssets(new Set())
      if (run) void loadCandidates(run.id)
    })

  const handleExport = (format: 'json' | 'csv'): Promise<void> =>
    withBusy(format === 'json' ? 'exportJson' : 'exportCsv', async () => {
      if (!run) return
      const res = await window.instadown.historical.exportRun(run.id, format)
      if (res === null) return
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      const name = res.path.split(/[\\/]/).pop() ?? res.path
      toast.success(t('historical.toast.exported', { name }))
    })

  const handleSaveKey = (): Promise<void> =>
    withBusy('key', async () => {
      const res = await window.instadown.historical.setSearchKey(keyInput.trim() || null)
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setKeyStatus(res)
      setKeyInput('')
      toast.success(t('historical.toast.keySaved'))
      void refreshSources()
    })

  const handleClearKey = (): Promise<void> =>
    withBusy('key', async () => {
      const res = await window.instadown.historical.setSearchKey(null)
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setKeyStatus(res)
      toast.success(t('historical.toast.keyCleared'))
      void refreshSources()
    })

  const toggleSource = (id: string): void => {
    setSelectedSources((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAsset = (assetId: string): void => {
    setSelectedAssets((prev) => {
      const next = new Set(prev)
      if (next.has(assetId)) next.delete(assetId)
      else next.add(assetId)
      return next
    })
  }

  const openPaste = (): void => {
    setPasteOpen(true)
    requestAnimationFrame(() => document.getElementById('historical-paste')?.focus())
  }

  const handleOpenFile = (path: string): void => {
    void window.instadown.openFile(path).catch(() => toast.error(t('historical.errors.openFailed')))
  }

  const handleRevealFile = (path: string): void => {
    void window.instadown
      .revealFile(path)
      .catch(() => toast.error(t('historical.errors.revealFailed')))
  }

  const steps = [
    t('historical.steps.source'),
    t('historical.steps.review'),
    t('historical.steps.save')
  ]

  return (
    <Dialog open={open} onClose={onClose} title={t('historical.title')} wide>
      <div className="space-y-4 px-5 py-4">
        <p className="max-w-prose text-xs leading-relaxed text-muted">
          {t('historical.subtitle')}
        </p>

        {/* 三步心智模型：选择来源 → 查看线索 → 检查并保存。
            当前步骤用颜色和 aria-current 标出，避免用户在一屏里找不到下一步。 */}
        <ol className="grid grid-cols-3 gap-2" aria-label={t('historical.title')}>
          {steps.map((label, index) => {
            const done = index < currentStep || (index === 2 && downloadedCount > 0)
            const active = index === currentStep
            return (
              <li
                key={label}
                aria-current={active ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs',
                  done && 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300',
                  active &&
                    !done &&
                    'border-rose-500/40 bg-rose-500/5 font-medium text-app',
                  !done && !active && 'border-app text-subtle'
                )}
              >
                <span
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums',
                    done
                      ? 'bg-emerald-600 text-white'
                      : active
                        ? 'bg-rose-600 text-white'
                        : 'bg-surface-hover text-subtle'
                  )}
                >
                  {done ? <Check className="h-3 w-3" /> : index + 1}
                </span>
                <span className="min-w-0 leading-tight">{label}</span>
              </li>
            )
          })}
        </ol>

        {/* ── 目标与来源 ─────────────────────────────────────────── */}
        <section className="rounded-xl border border-app bg-app-subtle p-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="historical-target"
                className="text-xs font-medium text-muted"
              >
                {t('historical.targetLabel')}
              </label>
              <Input
                id="historical-target"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t('historical.targetPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                disabled={busy || runActive}
                aria-describedby="historical-target-hint"
                className="mt-1.5"
              />
              <p
                id="historical-target-hint"
                className="mt-1.5 text-xs leading-relaxed text-subtle"
              >
                {t('historical.targetHint')}
              </p>
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-muted">
                {t('historical.sourcesTitle')}
              </div>
              <div className="mt-1.5">
                <HistoricalSourceList
                  sources={sources}
                  selected={selectedSources}
                  onToggle={toggleSource}
                  keyStatus={keyStatus}
                  keyInput={keyInput}
                  onKeyInput={setKeyInput}
                  onSaveKey={() => void handleSaveKey()}
                  onClearKey={() => void handleClearKey()}
                  busy={busy || runActive}
                  locked={runActive}
                />
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-app pt-3">
            <Button
              variant="primary"
              size="sm"
              disabled={
                busy || runActive || !username.trim() || validSourceIds.length === 0
              }
              onClick={() => void handleDiscover()}
            >
              {busyAction === 'discover' ? (
                <Spinner className="h-4 w-4" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              {t('historical.actions.discover')}
            </Button>
            {runActive && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void handleCancel()}
              >
                {busyAction === 'cancel' ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <X className="h-4 w-4" />
                )}
                {t('historical.actions.cancelRun')}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={busy || runActive || !username.trim()}
              onClick={() => void handleImportFile()}
            >
              {busyAction === 'importFile' ? (
                <Spinner className="h-4 w-4" />
              ) : (
                <FileUp className="h-4 w-4" />
              )}
              {t('historical.actions.importFile')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || runActive}
              onClick={() => (pasteOpen ? setPasteOpen(false) : openPaste())}
            >
              <ClipboardPaste className="h-4 w-4" />
              {t('historical.actions.pasteToggle')}
            </Button>
            {runActive && (
              <span className="text-xs text-subtle">{t('historical.run.locked')}</span>
            )}
          </div>
          {!runActive && validSourceIds.length === 0 && (
            <p role="status" className="mt-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              {hasOnlineSource
                ? t('historical.sourcesSelectHint')
                : t('historical.sourcesNoneAvailable')}
            </p>
          )}
        </section>

        {pasteOpen && (
          <section className="rounded-xl border border-app p-3">
            <label
              htmlFor="historical-paste"
              className="text-xs font-medium text-muted"
            >
              {t('historical.actions.pasteToggle')}
            </label>
            <textarea
              id="historical-paste"
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={t('historical.pastePlaceholder')}
              spellCheck={false}
              disabled={busy || runActive}
              aria-describedby="historical-paste-hint"
              className="mt-1.5 h-28 w-full resize-y rounded-lg border border-app bg-surface px-3 py-2 text-sm text-app placeholder:text-subtle focus-visible:border-zinc-400 focus-visible:outline-none disabled:opacity-60 dark:focus-visible:border-zinc-500"
            />
            <p id="historical-paste-hint" className="mt-1.5 text-xs leading-relaxed text-subtle">
              {t('historical.pasteHint')}
            </p>
            <div className="mt-2 flex justify-end">
              <Button
                variant="outline"
                size="sm"
                disabled={busy || runActive || !pasteText.trim()}
                onClick={() => void handleImportText()}
              >
                {busyAction === 'importText' ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {t('historical.actions.pasteSubmit')}
              </Button>
            </div>
          </section>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2.5"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
            <p className="min-w-0 flex-1 text-xs leading-relaxed text-rose-600 dark:text-rose-400">
              {error}
            </p>
            <button
              type="button"
              aria-label={t('historical.actions.dismiss')}
              className="rounded p-0.5 text-rose-500 hover:bg-rose-500/10"
              onClick={() => setError(null)}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {preview && (
          <section
            className="rounded-xl border border-app p-4"
            aria-labelledby="historical-import-title"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileUp className="h-4 w-4 text-muted" />
                <h3
                  id="historical-import-title"
                  className="text-sm font-semibold text-app"
                >
                  {t('historical.import.title')}
                </h3>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                {t('historical.import.cancel')}
              </Button>
            </div>
            <p className="mt-1 text-xs text-subtle">
              {t('historical.import.fileName', { name: preview.fileName })}
            </p>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <Stat
                label={t('historical.import.valid')}
                value={preview.valid}
                tone={preview.valid > 0 ? 'success' : 'default'}
              />
              <Stat
                label={t('historical.import.invalid')}
                value={preview.invalid}
                tone={preview.invalid > 0 ? 'danger' : 'default'}
              />
              <Stat
                label={t('historical.import.duplicates')}
                value={preview.duplicates}
                tone={preview.duplicates > 0 ? 'warning' : 'default'}
              />
            </div>

            {preview.invalid > 0 && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/5 p-2.5"
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {t('historical.import.errorsTitle')}
                </div>
                <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-subtle">
                  {preview.errors.slice(0, 5).map((err, i) => (
                    <li key={`${err.line}-${err.code}-${i}`} className="flex items-start gap-1.5">
                      <span className="mt-0.5 inline-flex min-w-5 items-center justify-center rounded bg-rose-500/10 px-1 font-mono text-[10px] text-rose-600 dark:text-rose-400">
                        {err.line}
                      </span>
                      <span className="min-w-0">
                        {t(IMPORT_ERROR_KEY[err.code])}
                      </span>
                    </li>
                  ))}
                </ul>
                {preview.invalid > 5 && (
                  <p className="mt-1.5 text-xs text-subtle">
                    {t('historical.import.errorMore', { n: preview.invalid - 5 })}
                  </p>
                )}
              </div>
            )}

            {preview.valid === 0 && (
              <p className="mt-3 text-xs text-rose-600 dark:text-rose-400">
                {t('historical.import.empty')}
              </p>
            )}

            {preview.sample.length > 0 && (
              <div className="mt-3">
                <h4 className="text-xs font-medium text-muted">
                  {t('historical.import.sampleTitle')}
                </h4>
                <ul className="mt-1.5 space-y-1">
                  {preview.sample.map((s, i) => (
                    <li
                      key={`${s.shortcode ?? s.canonicalPostUrl ?? i}`}
                      className="flex min-w-0 items-center gap-2 text-xs"
                    >
                      <span className="min-w-0 truncate font-mono text-app">
                        {s.shortcode ?? s.canonicalPostUrl}
                      </span>
                      <span className="min-w-0 truncate text-subtle">
                        {s.claimedAuthor ?? '—'}
                      </span>
                      <Badge tone="neutral" className="ml-auto shrink-0">
                        {t(EVIDENCE_TYPE_KEY[s.evidenceType])}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="mt-3 text-xs leading-relaxed text-subtle">
              {t('historical.import.hint')}
            </p>
            <div className="mt-3 flex justify-end">
              <Button
                variant="primary"
                size="sm"
                disabled={busy || preview.valid === 0}
                onClick={() => void handleCommitImport()}
              >
                {busyAction === 'commit' ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {t('historical.import.confirm', { n: preview.valid })}
              </Button>
            </div>
          </section>
        )}

        {run && (
          <section
            className="rounded-xl border border-app p-4"
            aria-labelledby="historical-run-title"
          >
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="h-4 w-4 text-muted" />
              <h3 id="historical-run-title" className="text-sm font-semibold text-app">
                {t('historical.run.title')}
              </h3>
              <span role="status" aria-live="polite">
                <Badge tone={RUN_STATUS_TONE[run.status]}>
                  {t(RUN_STATUS_KEY[run.status])}
                </Badge>
              </span>
              <span className="text-xs text-subtle">
                {t('historical.run.sources')}: {run.sourceCount}
              </span>
              <span className="text-xs text-subtle">
                {t('historical.run.candidates')}: {run.candidateCount}
              </span>
              <span className="text-xs text-subtle">
                {t('historical.run.evidence', {
                  new: run.newEvidenceCount,
                  linked: run.linkedEvidenceCount
                })}
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || runActive || run.candidateCount === 0}
                  onClick={() => void handleExport('json')}
                >
                  {busyAction === 'exportJson' ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <FileJson className="h-4 w-4" />
                  )}
                  {t('historical.actions.exportJson')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || runActive || run.candidateCount === 0}
                  onClick={() => void handleExport('csv')}
                >
                  {busyAction === 'exportCsv' ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4" />
                  )}
                  {t('historical.actions.exportCsv')}
                </Button>
              </div>
            </div>

            {run.errorSummary && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {t('historical.run.error', {
                    detail: describeRunError(run.errorSummary)
                  })}
                </span>
              </div>
            )}

            {candidates.length > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat
                  label={t('historical.identity.verified_official_post')}
                  value={summary.verified}
                  tone={summary.verified > 0 ? 'success' : 'default'}
                />
                <Stat
                  label={t('historical.summary.review')}
                  value={summary.review}
                  tone={summary.review > 0 ? 'warning' : 'default'}
                />
                <Stat
                  label={t('historical.identity.fan_archive_reference')}
                  value={summary.fan}
                  tone={summary.fan > 0 ? 'warning' : 'default'}
                />
                <Stat
                  label={t('historical.summary.saveable')}
                  value={summary.saveable}
                  tone={summary.saveable > 0 ? 'success' : 'default'}
                />
              </div>
            )}
          </section>
        )}

        {run && (
          <section className="space-y-2" aria-labelledby="historical-candidates-title">
            <div className="flex items-center gap-2">
              <ListTree className="h-4 w-4 text-muted" />
              <h3
                id="historical-candidates-title"
                className="text-sm font-semibold text-app"
              >
                {t('historical.candidates.title')}
              </h3>
              {candidates.length > 0 && (
                <span className="text-xs text-subtle">
                  {candidates.length}/{run.candidateCount}
                </span>
              )}
            </div>
            <div className="grid items-start gap-4 md:grid-cols-2">
              <HistoricalCandidateList
                items={candidates}
                selectedId={selectedCandidateId}
                loading={candidatesLoading || runActive}
                onSelect={setSelectedCandidateId}
                onImport={() => void handleImportFile()}
                onPaste={openPaste}
              />
              {detail ? (
                <HistoricalCandidateDetail
                  detail={detail}
                  selectedAssets={selectedAssets}
                  onToggleAsset={toggleAsset}
                  onInspect={() => void handleInspect()}
                  onEnqueue={() => void handleEnqueue()}
                  onOpenLink={(url) => void window.instadown.openExternal(url)}
                  onOpenFile={handleOpenFile}
                  onRevealFile={handleRevealFile}
                  onOpenHistory={onOpenHistory}
                  busy={busy}
                  busyAction={
                    busyAction === 'inspect' || busyAction === 'enqueue'
                      ? busyAction
                      : null
                  }
                />
              ) : (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-app px-4 py-8 text-center">
                  <ScanSearch className="mb-2 h-6 w-6 text-subtle" />
                  <p className="text-sm text-subtle">{t('historical.detail.selectHint')}</p>
                </div>
              )}
            </div>
          </section>
        )}

        <details className="group rounded-lg border border-app bg-app-subtle px-3 py-2">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t('historical.notes.title')}
            <ChevronDown className="ml-auto h-3.5 w-3.5 transition-transform group-open:rotate-180" />
          </summary>
          <div className="mt-2 space-y-1.5 text-xs leading-relaxed text-subtle">
            <p>{t('historical.notes.honest')}</p>
            <p>{t('historical.notes.noAutoDownload')}</p>
            <p>{t('historical.notes.sourceTerms')}</p>
          </div>
        </details>
      </div>
    </Dialog>
  )
}
