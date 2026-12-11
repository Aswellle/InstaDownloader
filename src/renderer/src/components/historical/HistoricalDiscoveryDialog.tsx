import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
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
import { useI18n } from '@/i18n'
import { HistoricalSourceList } from './HistoricalSourceList'
import { HistoricalCandidateList } from './HistoricalCandidateList'
import { HistoricalCandidateDetail } from './HistoricalCandidateDetail'
import {
  ERROR_KEY,
  IMPORT_ERROR_KEY,
  RUN_STATUS_KEY,
  RUN_STATUS_TONE
} from './historical-labels'

/**
 * 历史公开内容发现：独立弹窗，不重排主界面。
 *
 * 信息层级刻意区分：发现（候选）→ 核验（归属/可访问性）→ 许可 →
 * 已保存并校验。只有最后一种才显示为已归档；任何一步缺失都不提供
 * 下载入口。
 */
export function HistoricalDiscoveryDialog({
  open,
  onClose,
  defaultUsername
}: {
  open: boolean
  onClose: () => void
  defaultUsername?: string
}) {
  const { t } = useI18n()
  const [username, setUsername] = useState(defaultUsername ?? '')
  const [sources, setSources] = useState<HistoricalSourceView[]>([])
  const [selectedSources, setSelectedSources] = useState<Set<string>>(new Set(['wayback']))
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const describeError = useCallback(
    (e: HistoricalError): string => {
      const key = ERROR_KEY[e.code]
      return key ? t(key) : e.message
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

  // 打开时重置本次会话的界面状态（数据库记录仍保留），并刷新来源状态
  useEffect(() => {
    if (!open) return
    setUsername(defaultUsername ?? '')
    setSelectedSources(new Set(['wayback']))
    setRun(null)
    setCandidates([])
    setSelectedCandidateId(null)
    setDetail(null)
    setSelectedAssets(new Set())
    setPreview(null)
    setPasteOpen(false)
    setPasteText('')
    setKeyInput('')
    setError(null)
    void refreshSources()
  }, [open, defaultUsername, refreshSources])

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

  const summary = useMemo(
    () => ({
      verified: candidates.filter((c) => c.identityStatus === 'verified_official_post').length,
      fan: candidates.filter((c) => c.identityStatus === 'fan_archive_reference').length,
      review: candidates.filter(
        (c) =>
          c.identityStatus === 'probable_official_post' ||
          c.identityStatus === 'unverified_candidate'
      ).length,
      downloadable: candidates.reduce((n, c) => n + c.downloadableAssetCount, 0)
    }),
    [candidates]
  )

  const withBusy = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch {
      setError(t('historical.errors.sourceFailed'))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscover = (): Promise<void> =>
    withBusy(async () => {
      const target = username.trim()
      if (!target) {
        setError(t('historical.errors.invalid'))
        return
      }
      const ids = [...selectedSources].filter((id) =>
        sources.some((s) => s.id === id && s.enabled && s.configured)
      )
      if (ids.length === 0) {
        setError(t('historical.errors.invalid'))
        return
      }
      const res = await window.instadown.historical.startRun({
        username: target,
        sources: ids,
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
    withBusy(async () => {
      if (!run) return
      const res = await window.instadown.historical.cancelRun(run.id)
      if (isHistoricalError(res)) setError(describeError(res.error))
    })

  const handleImportFile = (): Promise<void> =>
    withBusy(async () => {
      const res = await window.instadown.historical.importFile({ username })
      if (res === null) return
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      setPreview(res)
    })

  const handleImportText = (): Promise<void> =>
    withBusy(async () => {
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
    withBusy(async () => {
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
    withBusy(async () => {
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
    withBusy(async () => {
      if (!detail || selectedAssets.size === 0) return
      const res = await window.instadown.historical.enqueueAssets([...selectedAssets])
      if (isHistoricalError(res)) {
        setError(describeError(res.error))
        return
      }
      if (res.taskIds.length > 0) {
        toast.success(t('historical.toast.enqueued', { n: res.taskIds.length }))
      }
      if (res.rejected.length > 0) {
        setError(t('historical.errors.assetNotDownloadable'))
      }
      const refreshed = await window.instadown.historical.getCandidate(detail.id)
      if (!isHistoricalError(refreshed) && refreshed) setDetail(refreshed)
      setSelectedAssets(new Set())
      if (run) void loadCandidates(run.id)
    })

  const handleExport = (format: 'json' | 'csv'): Promise<void> =>
    withBusy(async () => {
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
    withBusy(async () => {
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
    withBusy(async () => {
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

  return (
    <Dialog open={open} onClose={onClose} title={t('historical.title')} wide>
      <div className="space-y-5 px-5 py-4">
        <p className="text-xs text-muted">{t('historical.subtitle')}</p>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted">
            {t('historical.targetLabel')}
          </label>
          <Input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t('historical.targetPlaceholder')}
            autoComplete="off"
            spellCheck={false}
          />
        </div>

        <section>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
            {t('historical.sourcesTitle')}
          </h3>
          <HistoricalSourceList
            sources={sources}
            selected={selectedSources}
            onToggle={toggleSource}
            keyStatus={keyStatus}
            keyInput={keyInput}
            onKeyInput={setKeyInput}
            onSaveKey={() => void handleSaveKey()}
            onClearKey={() => void handleClearKey()}
            busy={busy}
          />
        </section>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={busy || !username.trim() || selectedSources.size === 0}
            onClick={() => void handleDiscover()}
          >
            {t('historical.actions.discover')}
          </Button>
          {run && (run.status === 'RUNNING' || run.status === 'PENDING') && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void handleCancel()}>
              {t('historical.actions.cancelRun')}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !username.trim()}
            onClick={() => void handleImportFile()}
          >
            {t('historical.actions.importFile')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => setPasteOpen((v) => !v)}
          >
            {t('historical.actions.pasteToggle')}
          </Button>
        </div>

        {pasteOpen && (
          <div className="space-y-2">
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={t('historical.pastePlaceholder')}
              spellCheck={false}
              className="h-28 w-full resize-y rounded-lg border border-app bg-surface px-3 py-2 text-sm text-app placeholder:text-subtle focus-visible:outline-none"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !pasteText.trim()}
              onClick={() => void handleImportText()}
            >
              {t('historical.actions.pasteSubmit')}
            </Button>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-600 dark:text-rose-400">
            {error}
          </div>
        )}

        {preview && (
          <section className="space-y-2 rounded-lg border border-app p-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-app">{t('historical.import.title')}</h3>
              <Button variant="ghost" size="sm" onClick={() => setPreview(null)}>
                {t('historical.import.cancel')}
              </Button>
            </div>
            <p className="text-xs text-muted">
              {t('historical.import.summary', {
                total: preview.total,
                valid: preview.valid,
                invalid: preview.invalid,
                duplicates: preview.duplicates
              })}
            </p>
            <p className="text-xs text-subtle">
              {t('historical.import.fileName', { name: preview.fileName })}
            </p>
            {preview.sample.length > 0 && (
              <div>
                <h4 className="text-xs font-medium text-muted">
                  {t('historical.import.sampleTitle')}
                </h4>
                <ul className="mt-1 space-y-0.5 text-xs text-subtle">
                  {preview.sample.map((s, i) => (
                    <li key={`${s.shortcode ?? s.canonicalPostUrl ?? i}`} className="truncate">
                      {s.shortcode ?? s.canonicalPostUrl} · {s.claimedAuthor ?? '—'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {preview.errors.length > 0 && (
              <div>
                <h4 className="text-xs font-medium text-muted">
                  {t('historical.import.errorsTitle')}
                </h4>
                <ul className="mt-1 space-y-0.5 text-xs text-subtle">
                  {preview.errors.slice(0, 5).map((err, i) => (
                    <li key={`${err.line}-${err.code}-${i}`}>
                      {t('historical.import.errorLine', {
                        line: err.line,
                        message: t(IMPORT_ERROR_KEY[err.code])
                      })}
                    </li>
                  ))}
                </ul>
                {preview.invalid > 5 && (
                  <p className="mt-1 text-xs text-subtle">
                    {t('historical.import.errorMore', { n: preview.invalid - 5 })}
                  </p>
                )}
              </div>
            )}
            <p className="text-xs text-subtle">{t('historical.import.hint')}</p>
            <Button
              variant="primary"
              size="sm"
              disabled={busy || preview.valid === 0}
              onClick={() => void handleCommitImport()}
            >
              {t('historical.import.confirm')}
            </Button>
          </section>
        )}

        {run && (
          <section className="space-y-2 rounded-lg border border-app p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-app">{t('historical.run.title')}</h3>
              <Badge tone={RUN_STATUS_TONE[run.status]}>{t(RUN_STATUS_KEY[run.status])}</Badge>
              <span className="text-xs text-subtle">
                {t('historical.run.sources')}: {run.sourceCount}
              </span>
              <span className="text-xs text-subtle">
                {t('historical.run.candidates')}: {run.candidateCount}
              </span>
              <div className="ml-auto flex gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleExport('json')}
                >
                  {t('historical.actions.exportJson')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleExport('csv')}
                >
                  {t('historical.actions.exportCsv')}
                </Button>
              </div>
            </div>
            {run.errorSummary && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                {t('historical.run.error', { detail: run.errorSummary })}
              </p>
            )}
            {candidates.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle">
                <span>
                  {t('historical.identity.verified_official_post')}: {summary.verified}
                </span>
                <span>
                  {t('historical.identity.fan_archive_reference')}: {summary.fan}
                </span>
                <span>
                  {t('historical.identity.probable_official_post')} /{' '}
                  {t('historical.identity.unverified_candidate')}: {summary.review}
                </span>
                <span>{t('historical.candidates.downloadable', { n: summary.downloadable })}</span>
              </div>
            )}
          </section>
        )}

        {run && (
          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                {t('historical.candidates.title')}
              </h3>
              {candidates.length > 0 && (
                <span className="text-xs text-subtle">
                  {candidates.length}/{run.candidateCount}
                </span>
              )}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <HistoricalCandidateList
                items={candidates}
                selectedId={selectedCandidateId}
                loading={candidatesLoading || run.status === 'RUNNING'}
                onSelect={setSelectedCandidateId}
              />
              {detail ? (
                <HistoricalCandidateDetail
                  detail={detail}
                  selectedAssets={selectedAssets}
                  onToggleAsset={toggleAsset}
                  onInspect={() => void handleInspect()}
                  onEnqueue={() => void handleEnqueue()}
                  onOpenLink={(url) => void window.instadown.openExternal(url)}
                  busy={busy}
                />
              ) : (
                <p className="text-sm text-subtle">{t('historical.detail.title')}</p>
              )}
            </div>
          </section>
        )}

        {busy && (
          <div className="flex items-center gap-2 text-xs text-subtle">
            <Spinner /> {t('historical.run.RUNNING')}
          </div>
        )}

        <div className="space-y-1 border-t border-app pt-3 text-xs text-subtle">
          <p>{t('historical.notes.honest')}</p>
          <p>{t('historical.notes.noAutoDownload')}</p>
          <p>{t('historical.notes.sourceTerms')}</p>
        </div>
      </div>
    </Dialog>
  )
}
