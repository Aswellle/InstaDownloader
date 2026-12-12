import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Download,
  ExternalLink,
  RotateCcw,
  Sparkles,
  X
} from 'lucide-react'
import {
  canCheckForUpdates,
  isUpdateBannerVisible,
  type UpdateState
} from '@shared/update'
import { Button, Progress, Spinner } from '@/components/ui/primitives'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog } from '@/components/ui/dialog'
import { useUpdateStore } from '@/stores/update'
import { useI18n } from '@/i18n'
import type { MessageKey } from '@/i18n/zh-CN'
import { formatBytes, formatSpeed } from '@/lib/utils'
import { errorMessage } from '@/lib/app-error'
import { toastError } from '@/lib/toast-error'

function errorTitleKey(state: UpdateState): MessageKey {
  switch (state.errorCode) {
    case 'check-timeout':
      return 'update.checkTimeout'
    case 'check-failed':
      return 'update.checkFailed'
    case 'download-failed':
      return 'update.downloadFailed'
    case 'install-failed':
      return 'update.installFailed'
    case 'invalid-version':
      return 'update.invalidVersion'
    default:
      return 'update.error'
  }
}

/**
 * 应用内更新横幅。
 *
 * 只消费主进程状态机；下载/安装都由用户显式点击触发。
 * 关闭策略：
 * - available：记住忽略的版本号（localStorage），下一版本重新提示；
 * - downloading/downloaded/installing/error：只隐藏本次会话，避免把进度藏死。
 */
export function UpdateBanner() {
  const { t } = useI18n()
  const state = useUpdateStore((s) => s.state)
  const dismissedVersion = useUpdateStore((s) => s.dismissedVersion)
  const hiddenForSession = useUpdateStore((s) => s.hiddenForSession)
  const dismiss = useUpdateStore((s) => s.dismiss)
  const hideForSession = useUpdateStore((s) => s.hideForSession)
  const check = useUpdateStore((s) => s.check)
  const download = useUpdateStore((s) => s.download)
  const install = useUpdateStore((s) => s.install)
  const [confirmInstall, setConfirmInstall] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)

  // 状态切换（例如开始下载）时收起详情，避免弹窗停留在旧版本的说明上。
  useEffect(() => {
    setNotesOpen(false)
  }, [state?.phase, state?.latestVersion])

  if (!state || !isUpdateBannerVisible(state, dismissedVersion, hiddenForSession)) return null

  const version = state.latestVersion ?? ''
  const isError = state.phase === 'error'
  const isBusy = state.phase === 'downloading' || state.phase === 'installing'
  const canRetryCheck = isError && canCheckForUpdates(state)

  const run = (fn: () => Promise<void>) => {
    void fn().catch((e) => {
      toastError(t('update.actionFailed', { detail: errorMessage(e) }))
    })
  }

  const close = () => {
    if (state.phase === 'available') dismiss()
    else hideForSession()
  }

  const retry = () => {
    if (state.errorCode === 'download-failed') run(download)
    else if (state.errorCode === 'install-failed') setConfirmInstall(true)
    else run(check)
  }

  return (
    <section
      aria-live="polite"
      className={
        isError
          ? 'flex w-full min-w-0 shrink-0 items-start gap-2 overflow-hidden border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-700 dark:text-amber-300'
          : 'flex w-full min-w-0 shrink-0 items-start gap-2 overflow-hidden border-b border-rose-500/30 bg-rose-500/5 px-4 py-2 text-xs'
      }
    >
      {isError ? (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      ) : isBusy ? (
        <Spinner className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
      ) : (
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
      )}

      <div className="min-w-0 flex-1">
        {state.phase === 'available' && (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold text-app">
                {t('update.availableTitle', { version })}
              </span>
              <span className="text-subtle">
                {t('update.currentVersion', { version: state.currentVersion })}
              </span>
            </div>
            {state.releaseNotes && (
              <div className="mt-1 flex w-fit max-w-[min(100%,42rem)] min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate text-subtle" title={state.releaseNotes}>
                  {state.releaseNotes}
                </span>
                <button
                  type="button"
                  onClick={() => setNotesOpen(true)}
                  aria-haspopup="dialog"
                  className="shrink-0 whitespace-nowrap text-[11px] font-medium text-rose-500 transition-colors hover:text-rose-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 dark:text-rose-400 dark:hover:text-rose-300"
                >
                  {t('update.viewNotes')}
                </button>
              </div>
            )}
          </>
        )}

        {state.phase === 'downloading' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="font-semibold text-app">
                {t('update.downloadingTitle', { version })}
              </span>
              <span className="tabular-nums text-subtle">
                {Math.round((state.progress ?? 0) * 100)}%
                {state.bytesPerSecond
                  ? ` · ${formatSpeed(state.bytesPerSecond)}`
                  : state.total
                    ? ` · ${formatBytes(state.total)}`
                    : ''}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={t('update.downloadingTitle', { version })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((state.progress ?? 0) * 100)}
              className="mt-1.5"
            >
              <Progress value={state.progress ?? 0} />
            </div>
          </>
        )}

        {state.phase === 'downloaded' && (
          <>
            <div className="font-semibold text-app">
              {t('update.downloadedTitle', { version })}
            </div>
            <p className="mt-0.5 text-subtle">{t('update.installHint')}</p>
          </>
        )}

        {state.phase === 'installing' && (
          <div className="font-semibold text-app">{t('update.installing')}</div>
        )}

        {isError && (
          <>
            <div className="font-semibold">{t(errorTitleKey(state))}</div>
            <p className="mt-0.5 line-clamp-2 text-subtle">
              {state.error || t('update.errorHint')}
            </p>
          </>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
        {state.phase === 'available' && (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={close}
            >
              {t('update.later')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => run(download)}
            >
              <Download className="h-3.5 w-3.5" /> {t('update.updateNow')}
            </Button>
          </>
        )}

        {state.phase === 'downloading' && (
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={close}>
            {t('update.hide')}
          </Button>
        )}

        {state.phase === 'downloaded' && (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={close}
            >
              {t('update.later')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => setConfirmInstall(true)}
            >
              <RotateCcw className="h-3.5 w-3.5" /> {t('update.installNow')}
            </Button>
          </>
        )}

        {isError && (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() =>
                void window.instadown.openExternal(state.manualUrl).catch(() => {})
              }
            >
              <ExternalLink className="h-3.5 w-3.5" /> {t('update.manualDownload')}
            </Button>
            {canRetryCheck || state.errorCode === 'download-failed' || state.errorCode === 'install-failed' ? (
              <Button
                variant="primary"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={retry}
              >
                <RotateCcw className="h-3.5 w-3.5" /> {t('common.retry')}
              </Button>
            ) : null}
          </>
        )}

        {state.phase !== 'installing' && (
          <button
            type="button"
            onClick={close}
            aria-label={t('update.close')}
            title={t('update.close')}
            className="rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-app focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <ConfirmDialog
        open={confirmInstall}
        title={t('update.installConfirmTitle')}
        message={t('update.installConfirmDesc', { version })}
        confirmLabel={t('update.installNow')}
        danger={false}
        confirmVariant="primary"
        onConfirm={() => {
          setConfirmInstall(false)
          run(install)
        }}
        onCancel={() => setConfirmInstall(false)}
      />

      <Dialog
        open={notesOpen && !!state.releaseNotes}
        onClose={() => setNotesOpen(false)}
        title={t('update.notesTitle', { version })}
        wide
        footer={
          <Button
            variant="primary"
            size="sm"
            autoFocus
            onClick={() => setNotesOpen(false)}
          >
            {t('update.gotIt')}
          </Button>
        }
      >
        <div className="px-5 py-4">
          <p className="whitespace-pre-line break-words text-xs leading-relaxed text-muted">
            {state.releaseNotes}
          </p>
        </div>
      </Dialog>
    </section>
  )
}
