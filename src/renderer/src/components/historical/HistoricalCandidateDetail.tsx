import type { HistoricalAssetView, HistoricalCandidateDetail } from '@shared/historical'
import { DOWNLOADABLE_RIGHTS } from '@shared/historical'
import { Badge, Button, Checkbox } from '@/components/ui/primitives'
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

/** 只有文件可访问且许可明确的状态才显示选择框 */
function canSelect(asset: HistoricalAssetView): boolean {
  return (
    (asset.assetStatus === 'public_copy_available' || asset.assetStatus === 'download_failed') &&
    DOWNLOADABLE_RIGHTS.includes(asset.rightsStatus)
  )
}

export function HistoricalCandidateDetail({
  detail,
  selectedAssets,
  onToggleAsset,
  onInspect,
  onEnqueue,
  onOpenLink,
  busy
}: {
  detail: HistoricalCandidateDetail
  selectedAssets: Set<string>
  onToggleAsset: (assetId: string) => void
  onInspect: () => void
  onEnqueue: () => void
  onOpenLink: (url: string) => void
  busy: boolean
}) {
  const { t } = useI18n()
  const canInspect = detail.assets.some(
    (a) =>
      !!a.publicAssetUrl &&
      a.assetStatus !== 'queued' &&
      a.assetStatus !== 'downloaded_verified'
  )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={IDENTITY_TONE[detail.identityStatus]}>
          {t(IDENTITY_KEY[detail.identityStatus])}
        </Badge>
        <span className="text-sm font-semibold text-app">
          {detail.shortcode ?? detail.canonicalPostUrl ?? detail.id}
        </span>
        <span className="text-xs text-subtle">
          {detail.publishedAt
            ? `${formatDate(detail.publishedAt)} · ${t(CONFIDENCE_KEY[detail.publishedAtConfidence])}`
            : t('historical.candidates.publishedUnknown')}
        </span>
      </div>

      {detail.claimedAuthor && (
        <p className="text-xs text-subtle">
          {t('historical.detail.authority')}: {detail.claimedAuthor}
        </p>
      )}

      <section>
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          {t('historical.detail.evidence')}
        </h4>
        {detail.evidence.length === 0 ? (
          <p className="text-xs text-subtle">{t('historical.detail.noEvidence')}</p>
        ) : (
          <div className="space-y-1.5">
            {detail.evidence.map((e) => (
              <div key={e.id} className="rounded-lg border border-app px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone="neutral">{t(EVIDENCE_TYPE_KEY[e.evidenceType])}</Badge>
                  <span className="text-muted">{e.sourceDisplayName}</span>
                  <span className="text-subtle">{formatDate(e.observedAt)}</span>
                  <button
                    className="ml-auto text-rose-500 hover:underline"
                    onClick={() => onOpenLink(e.sourcePageUrl)}
                  >
                    {t('historical.actions.openLink')}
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

      <section>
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
                        onChange={() => onToggleAsset(asset.id)}
                      />
                    )}
                    <Badge tone={ASSET_STATUS_TONE[asset.assetStatus]}>
                      {t(ASSET_STATUS_KEY[asset.assetStatus])}
                    </Badge>
                    <Badge tone="neutral">{t(RIGHTS_KEY[asset.rightsStatus])}</Badge>
                    <span className="text-xs text-subtle">
                      #{asset.mediaIndex + 1} · {asset.mediaType}
                    </span>
                    {asset.publicAssetUrl && (
                      <button
                        className="ml-auto text-xs text-rose-500 hover:underline"
                        onClick={() => onOpenLink(asset.publicAssetUrl!)}
                      >
                        {t('historical.actions.openLink')}
                      </button>
                    )}
                  </div>
                  {!selectable && (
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

      <p className="text-xs text-subtle">{t('historical.detail.inspectHint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={busy || !canInspect} onClick={onInspect}>
          {t('historical.actions.inspect')}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || selectedAssets.size === 0}
          onClick={onEnqueue}
        >
          {t('historical.actions.enqueue', { n: selectedAssets.size })}
        </Button>
      </div>
    </div>
  )
}
