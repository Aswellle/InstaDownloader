import {
  Download,
  ExternalLink,
  Link2,
  ScanSearch
} from 'lucide-react'
import type { HistoricalAssetView, HistoricalCandidateDetail } from '@shared/historical'
import { DOWNLOADABLE_RIGHTS } from '@shared/historical'
import { Badge, Button, Checkbox, Spinner } from '@/components/ui/primitives'
import { formatBytes, formatDate } from '@/lib/utils'
import { useI18n } from '@/i18n'
import {
  ASSET_STATUS_KEY,
  ASSET_STATUS_TONE,
  CONFIDENCE_KEY,
  EVIDENCE_TYPE_KEY,
  IDENTITY_KEY,
  IDENTITY_TONE,
  RIGHTS_KEY
} from './historical-labels'

type BusyAction = 'inspect' | 'enqueue' | null

/** 只有文件可访问且许可明确的状态才显示选择框 */
function canSelect(asset: HistoricalAssetView): boolean {
  return (
    (asset.assetStatus === 'public_copy_available' || asset.assetStatus === 'download_failed') &&
    DOWNLOADABLE_RIGHTS.includes(asset.rightsStatus)
  )
}

function mediaTypeLabel(
  type: HistoricalAssetView['mediaType'],
  t: ReturnType<typeof useI18n>['t']
): string {
  if (type === 'image') return t('common.image')
  if (type === 'video') return t('common.video')
  return '—'
}

export function HistoricalCandidateDetail({
  detail,
  selectedAssets,
  onToggleAsset,
  onInspect,
  onEnqueue,
  onOpenLink,
  busy,
  busyAction = null
}: {
  detail: HistoricalCandidateDetail
  selectedAssets: Set<string>
  onToggleAsset: (assetId: string) => void
  onInspect: () => void
  onEnqueue: () => void
  onOpenLink: (url: string) => void
  busy: boolean
  busyAction?: BusyAction
}) {
  const { t } = useI18n()
  const canInspect = detail.assets.some(
    (a) =>
      !!a.publicAssetUrl &&
      a.assetStatus !== 'queued' &&
      a.assetStatus !== 'downloaded_verified'
  )

  return (
    <div className="rounded-xl border border-app p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={IDENTITY_TONE[detail.identityStatus]} className="shrink-0">
          {t(IDENTITY_KEY[detail.identityStatus])}
        </Badge>
        <span className="min-w-0 truncate font-mono text-sm font-semibold text-app">
          {detail.shortcode ?? detail.canonicalPostUrl ?? detail.id}
        </span>
        <span className="text-xs text-subtle">
          {detail.publishedAt
            ? `${formatDate(detail.publishedAt)} · ${t(CONFIDENCE_KEY[detail.publishedAtConfidence])}`
            : t('historical.candidates.publishedUnknown')}
        </span>
      </div>

      {detail.canonicalPostUrl && (
        <button
          type="button"
          onClick={() => onOpenLink(detail.canonicalPostUrl!)}
          className="mt-1.5 flex max-w-full items-center gap-1 text-xs text-rose-600 hover:underline dark:text-rose-400"
        >
          <Link2 className="h-3 w-3 shrink-0" />
          <span className="truncate">{detail.canonicalPostUrl}</span>
        </button>
      )}

      {detail.claimedAuthor && (
        <p className="mt-1 text-xs text-subtle">
          {t('historical.detail.authority')}: {detail.claimedAuthor}
        </p>
      )}

      <section className="mt-3">
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          {t('historical.detail.evidence')}
        </h4>
        {detail.evidence.length === 0 ? (
          <p className="text-xs text-subtle">{t('historical.detail.noEvidence')}</p>
        ) : (
          <div className="space-y-1.5">
            {detail.evidence.map((e) => (
              <div
                key={e.id}
                className="rounded-lg border border-app bg-app-subtle px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone="neutral">{t(EVIDENCE_TYPE_KEY[e.evidenceType])}</Badge>
                  <span className="text-muted">{e.sourceDisplayName}</span>
                  <span className="text-subtle">{formatDate(e.observedAt)}</span>
                  <button
                    type="button"
                    className="ml-auto inline-flex items-center gap-1 text-rose-600 hover:underline dark:text-rose-400"
                    onClick={() => onOpenLink(e.sourcePageUrl)}
                  >
                    {t('historical.actions.openLink')}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
                {e.canonicalUrl && (
                  <div className="mt-1 truncate text-xs text-subtle" title={e.canonicalUrl}>
                    {e.canonicalUrl}
                  </div>
                )}
                {e.claimedAuthor && (
                  <div className="mt-1 text-xs text-subtle">
                    {t('historical.detail.authority')}: {e.claimedAuthor}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mt-3">
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          {t('historical.detail.assets')}
        </h4>
        {detail.assets.length === 0 ? (
          <p className="text-xs text-subtle">{t('historical.detail.noAssets')}</p>
        ) : (
          <div className="space-y-1.5">
            {detail.assets.map((asset) => {
              const selectable = canSelect(asset)
              return (
                <div key={asset.id} className="rounded-lg border border-app px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectable && (
                      <Checkbox
                        checked={selectedAssets.has(asset.id)}
                        aria-label={t('historical.detail.selectAsset')}
                        onChange={() => onToggleAsset(asset.id)}
                      />
                    )}
                    <Badge tone={ASSET_STATUS_TONE[asset.assetStatus]}>
                      {t(ASSET_STATUS_KEY[asset.assetStatus])}
                    </Badge>
                    <Badge tone="neutral">{t(RIGHTS_KEY[asset.rightsStatus])}</Badge>
                    <span className="text-xs text-subtle">
                      #{asset.mediaIndex + 1} · {mediaTypeLabel(asset.mediaType, t)}
                    </span>
                    {asset.publicAssetUrl && (
                      <button
                        type="button"
                        className="ml-auto inline-flex items-center gap-1 text-xs text-rose-600 hover:underline dark:text-rose-400"
                        onClick={() => onOpenLink(asset.publicAssetUrl!)}
                      >
                        {t('historical.actions.openLink')}
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  {asset.publicAssetUrl && !selectable && (
                    <p className="mt-1 text-xs text-subtle">
                      {t('historical.detail.notDownloadable')}
                    </p>
                  )}
                  {asset.mimeType && (
                    <p className="mt-1 text-xs text-subtle">
                      {asset.mimeType}
                      {asset.byteSize != null ? ` · ${formatBytes(asset.byteSize)}` : ''}
                    </p>
                  )}
                  {asset.rightsBasisUrl && (
                    <button
                      type="button"
                      className="mt-1 inline-flex items-center gap-1 text-xs text-rose-600 hover:underline dark:text-rose-400"
                      onClick={() => onOpenLink(asset.rightsBasisUrl!)}
                    >
                      {t('historical.detail.rightsBasis')}
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  )}
                  {asset.sha256 && (
                    <p className="mt-1 break-all text-xs text-subtle">
                      {t('historical.detail.sha256')}: {asset.sha256}
                    </p>
                  )}
                  {asset.localPath && (
                    <p className="mt-1 break-all text-xs text-subtle">
                      {t('historical.detail.localPath')}: {asset.localPath}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      <p className="mt-3 text-xs leading-relaxed text-subtle">
        {t('historical.detail.inspectHint')}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={busy || !canInspect} onClick={onInspect}>
          {busyAction === 'inspect' ? (
            <Spinner className="h-4 w-4" />
          ) : (
            <ScanSearch className="h-4 w-4" />
          )}
          {t('historical.actions.inspect')}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || selectedAssets.size === 0}
          onClick={onEnqueue}
        >
          {busyAction === 'enqueue' ? (
            <Spinner className="h-4 w-4" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          {t('historical.actions.enqueue', { n: selectedAssets.size })}
        </Button>
      </div>
    </div>
  )
}
